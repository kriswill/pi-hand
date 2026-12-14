// All single-target approvals run in Pi. Only batch operations remain offline estimates.
import { SessionManager } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configure, fixture, requests, server } from './fixture.ts';
import { rpcTurn } from './pictx-rpc.ts';

const home = await mkdtemp(join(tmpdir(), 'pi-hand-efficiency-'));
const agent = join(home, 'agent'), cwd = join(home, 'project');
const env = { HOME: home, TMPDIR: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1' };
const flags = ['--hand-pictx', '--hand-proposals', '--hand-feedback'];
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const open = (path: string) => SessionManager.open(path, home, cwd);
const helper = (command: string) => ({ command, description: 'Review history' });
const review = 'Review the two obsolete build logs. Keep the signed decision and warnings.';

async function measure(old: boolean) {
  requests.length = 0;
  const path = join(home, old ? 'old.jsonl' : 'recent.jsonl');
  const logs = ['a', 'b'].map(name => ({ command: `echo ${name} >> runs; cat ${name}`, description: `Obsolete build ${name}` }));
  const other = Array.from({ length: 11 }, (_, i) => ({ command: `printf warning${i}`, description: `Keep warning ${i}` }));
  const keep = { command: 'cat decision', description: 'Signed current decision' };
  const command = [...(old ? [...logs, ...other] : [...other, ...logs]), keep];
  const seeded = await rpcTurn({ cwd, env, path, flags, command, message: 'Keep the API stable. Check 14 artifacts.' });
  assert.equal(seeded.errors + seeded.dialogs, 0);
  const base = open(path);
  const ids = base.getBranch().flatMap(e => e.type === 'message' && e.message.role === 'assistant' &&
    e.message.stopReason === 'toolUse' ? [e.id] : []);
  assert.equal(ids.length, command.length);
  const targets = logs.map(log => ids[command.indexOf(log)]!);
  const pages = old ? 3 : 1;
  const plan = ['pictx list', 'pictx list 2', 'pictx list 3'].slice(0, pages)
    .concat(targets.map(id => `pictx exclude ${id}`));
  const fork = () => open(path).createBranchedSession(base.getLeafId()!)!;
  const passive = await rpcTurn({ cwd, env, path: fork(), flags, message: review });
  const before = requests.length;
  const edited = fork();
  const actual = await rpcTurn({ cwd, env, path: edited, flags, command: plan.map(helper), message: review, approve: true });
  assert.equal(actual.errors, 0);
  assert.equal(actual.dialogs, 2);
  assert.deepEqual(actual.first, passive.first);
  const direct = await rpcTurn({ cwd, env, path: fork(), flags, command: plan.slice(pages).map(helper),
    message: review, approve: true });
  assert.equal(direct.errors + passive.errors + passive.dialogs, 0);
  assert.equal(direct.dialogs, 2);
  assert.deepEqual(direct.first, passive.first);
  // Each projection must drop exactly the approved pairs, not the (larger) decision.
  const original = passive.first.messages;
  const pairs = logs.map(log => {
    const i = original.findIndex(m => JSON.stringify(m).includes(log.command));
    assert.ok(i > 0 && original[i]!.role === 'assistant' && original[i+1]!.role === 'tool');
    return original.slice(i, i + 2);
  });
  const projection = (count: number) => original.filter(m => !pairs.slice(0, count).flat().includes(m));
  for (const [turn, discovery] of [[direct, 0], [actual, pages]] as const) {
    assert.equal(turn.calls.length, discovery + 3);
    for (const [i, body] of turn.calls.entries()) {
      const expected = projection(Math.max(0, i - discovery));
      assert.deepEqual(body.messages.slice(0, body.messages.length - 2 * i), expected);
    }
    assert.ok(turn.last.messages.some(m => m.role === 'tool' && m.content.startsWith('decision:')));
  }
  const metadata = actual.calls.slice(1, pages + 1).map(body => body.messages.at(-1)!.content);
  // Fill in unseen rows on a separate unscored fork for offline comparisons.
  const catalog = old ? metadata : (await rpcTurn({ cwd, env, path: fork(), flags, message: review,
    command: ['pictx list', 'pictx list 2', 'pictx list 3'].map(helper) })).calls.slice(1).map(b => b.messages.at(-1)!.content);
  const rows = catalog.flatMap(page => page.split('\n').slice(1).map(line => JSON.parse(line) as {
    id: string; description: string; bytes: number;
  }));
  assert.deepEqual(catalog.slice(0, pages), metadata);
  assert.deepEqual(rows.map(r => r.id), [...ids].reverse());
  const filtered = rows.filter(r => r.description.startsWith('Obsolete'));
  assert.deepEqual(filtered.map(r => r.id).sort(), [...targets].sort());
  const ranked = rows.slice().sort((a,b) => b.bytes - a.bytes).slice(0,6);
  assert.equal(ranked[0]!.description, keep.description);
  assert.deepEqual(ranked.filter(r => r.description.startsWith('Obsolete')).map(r => r.id), targets);
  // Rebuild calls with the fixture’s wire IDs. Never dispatch a batch.
  const receipt = actual.output;
  assert.match(receipt, /not an approval/);
  const first = actual.calls[1]!.messages.at(-1)!;
  assert.ok('tool_call_id' in first && typeof first.tool_call_id === 'string');
  const firstId = Number(first.tool_call_id.split('_').at(-1));
  function replay(list: string[], commands: string[], batch = false) {
    const bodies: unknown[] = [actual.first];
    const tail: unknown[] = [];
    const edits = batch ? [`pictx exclude ${targets.join(' ')}`] : plan.slice(pages);
    for (const [i, cmd] of [...commands, ...edits].entries()) {
      const id = `call_fixture_${firstId + i}`;
      const call = { role: 'assistant', content: null, tool_calls: [{ id, type: 'function',
        function: { name: 'bash', arguments: JSON.stringify(helper(cmd)) } }] };
      const result = { role: 'tool', content: list[i] ?? receipt, tool_call_id: id };
      tail.push(call, result);
      const removed = i < list.length ? 0 : batch ? targets.length : i + 1 - list.length;
      bodies.push({ ...actual.first, messages: [...projection(removed), ...tail] });
    }
    return bodies;
  }
  assert.equal(JSON.stringify(replay(metadata, plan.slice(0, pages))) === JSON.stringify(actual.calls), true);
  const page = (header: string, items: typeof rows) => [header, ...items.map(r => JSON.stringify(r))].join('\n');
  const top = [page('By size 1/3', ranked)];
  const matches = [page('Matches 1/1', filtered)];
  const total = (bodies: unknown[]) => bodies.reduce<number>((s,b) => s + bytes(b), 0);
  const report = (name: string, bodies: unknown[]) => {
    console.log(`${name}: requests=${bodies.length}, total=${total(bodies)}, final=${bytes(bodies.at(-1))}`);
  };
  console.log(old ? 'Buried targets' : 'Recent targets');
  report('actual passive', passive.calls);
  report('actual paged', actual.calls);
  report('actual known IDs', direct.calls);
  for (const [name, cmd, expected] of [
    ['ranked', 'pictx list largest', top], ['filtered', 'pictx find Obsolete', matches],
  ] as const) {
    requests.length = before; // use the same synthetic call IDs as replay
    const test = await rpcTurn({ cwd, env, path: fork(), flags, message: review, approve: true,
      command: [cmd, ...plan.slice(pages)].map(helper) });
    assert.equal(test.errors, 0);
    assert.equal(test.dialogs, 2);
    assert.deepEqual(test.previews, actual.previews);
    assert.equal(test.calls[1]!.messages.at(-1)!.content, expected[0]);
    assert.ok(JSON.stringify(test.calls) === JSON.stringify(replay(expected, [cmd])), `${name} differs from replay`);
    if (old) assert.ok(total(test.calls) < total(actual.calls));
    report(`actual ${name}`, test.calls);
  }
  report('offline paged batch', replay(metadata, plan.slice(0, pages), true));
  report('offline filtered batch', replay(matches, ['pictx find Obsolete'], true));
  for (let i = 1; i >= 0; i--) {
    const message = i === 1 ? '/hand context undo' : `/hand context restore ${targets[0]}`;
    const recovery = await rpcTurn({ cwd, env, path: edited, flags, message, approve: true });
    assert.equal(recovery.dialogs, 1);
    assert.ok(recovery.notes.some(n => n.includes('saved')));
    const restored = await rpcTurn({ cwd, env, path: edited, flags, message: 'Check recovery.' });
    assert.equal(restored.errors + restored.dialogs, 0);
    const prior = projection(i);
    assert.deepEqual(restored.first.messages.slice(0, prior.length), prior);
  }
}

try {
  await mkdir(agent); await mkdir(cwd); await configure(agent);
  fixture.usage = true;
  for (const [name, size] of [['a', 16384], ['b', 8192], ['decision', 24576]] as const)
    await writeFile(join(cwd, name), `${name}:`.padEnd(size, 'x'));
  await measure(true); await measure(false);
  assert.equal(await readFile(join(cwd, 'runs'), 'utf8'), 'a\nb\na\nb\n');
} finally { server.stop(true); await rm(home, { recursive: true, force: true }); }
