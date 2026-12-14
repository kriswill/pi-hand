// Isolated real RPC sessions; inspect the literal payload, not just the tool callback.
import { SessionManager } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type Event } from '../tui/rpc.ts';
import { configure, fixture, pi, requests, server } from './fixture.ts';

const home = await mkdtemp(join(tmpdir(), 'pi-hand-pictx-'));
const agent = join(home, 'agent'), cwd = join(home, 'project');
const env = { HOME: home, TMPDIR: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1' };
const session = join(home, 'test.jsonl');
const flags = ['--hand-pictx'];
async function run(path: string, command?: string, extras = flags, message = 'MORE', approve = false, grant?: {id: string; revoke?: boolean}) {
  const events: Event[] = [];
  const rpc = connect({ bin: pi!, cwd, env, args: ['--no-extensions', '--no-mcp', '--provider', 'localtest',
    '--model', 'fixture', '--session', path, ...extras] }, e => events.push(e));
  const running = rpc.run();
  let release = () => {};
  if (grant) fixture.hold = new Promise<void>(resolve => { release = resolve; });
  try {
    const previews: string[] = [];
    const notes: string[] = [];
    let errors = 0;
    const start = requests.length;
    fixture.bashCall = command ? { command, description: 'Inspect data' } : undefined;
    fixture.repeat = start + 1;
    rpc.send({ type: 'prompt', message });
    const deadline = Date.now() + 8000;
    let action: string | undefined;
    for (;;) {
      if (grant && !action && requests.length > start) {
        action = rpc.send({ type: 'prompt', message: `/hand context grant exclude ${grant.id}` });
      }
      assert.ok(Date.now() < deadline, 'RPC timeout');
      const e = events.shift();
      if (!e) { await Bun.sleep(10); continue; }
      if (e.type === 'extension_error' || (e.type === 'response' && !e.success)) throw new Error(e.error);
      if (e.type === 'response' && e.id === action && grant) {
        if (grant.revoke) {
          grant.revoke = false;
          action = rpc.send({ type: 'prompt', message: '/hand context revoke' });
        } else release();
        continue;
      }
      if (e.type === 'message_end' && e.message.role === 'assistant' && e.message.stopReason === 'error') errors++;
      if (e.type === 'extension_ui_request') {
        if (e.method === 'input') {
          previews.push(e.title);
          rpc.send({ type: 'extension_ui_response', id: e.id, value: (approve || (grant && e.title.startsWith('Delegate ONE'))) ? 'yes' : '' });
        }
        if (e.method === 'confirm') {
          rpc.send({ type: 'extension_ui_response', id: e.id, confirmed: approve });
        }
        if (e.method === 'notify') notes.push(e.message);
      }
      if (e.type === 'agent_settled' || (e.type === 'response' && e.command === 'prompt' && e.data.disposition === 'handled')) break;
    }
    const calls = requests.slice(start);
    if (message.startsWith('/')) assert.equal(calls.length, 0);
    else assert.equal(calls.length, command ? 2 : 1);
    return { previews, notes, errors, first: calls[0]!, last: calls.at(-1)!, output: calls.at(-1)?.messages.at(-1)?.content ?? '' };
  } finally { release(); fixture.hold = undefined; rpc.close(); await running; }
}
try {
  await mkdir(agent); await mkdir(cwd); await configure(agent);
  await writeFile(join(cwd, 'AGENTS.md'), 'PROJECT_MARK');
  const open = (path = session) => SessionManager.open(path, home, cwd);
  await run(session, `printf '%s%s' PRIVATE _RESULT`, [], 'FIRST');
  const base = open();
  const pair = base.getBranch().find(e => e.type === 'message' && e.message.role === 'assistant')!;
  const id = pair.id;
  const fork = () => open().createBranchedSession(base.getLeafId()!)!;
  const baseline = (await run(fork(), undefined, [])).first;
  const feedback = (await run(fork(), undefined, ['--hand-feedback'])).first;
  assert.deepEqual(feedback, baseline);
  const enabled = (await run(fork())).first;
  assert.deepEqual(enabled.tools, baseline.tools);
  assert.deepEqual(enabled.messages.slice(1), baseline.messages.slice(1));
  assert.match(JSON.stringify(enabled.messages[0]), /pictx status/);
  const old = Buffer.from(JSON.stringify(baseline)), next = Buffer.from(JSON.stringify(enabled));
  console.log(`pictx hint +${next.length-old.length} bytes; shared prefix ${old.findIndex((v,i)=>v!==next[i])} bytes`);
  const disabled = (await run(fork(), undefined, [...flags, '--no-tools'])).first;
  assert.doesNotMatch(JSON.stringify(disabled.messages[0]), /pictx status/);
  assert.equal(disabled.tools?.length ?? 0, 0);
  const untrusted = await run(fork(), 'pictx list', [...flags, '--no-approve']);
  assert.match(untrusted.output, /unavailable/);
  assert.doesNotMatch(JSON.stringify(untrusted.first.messages[0]), /pictx status/);
  const branch = fork();
  const list = await run(branch, 'pictx list');
  assert.match(list.output, /Bash pairs 1\/1/);
  assert.ok(list.output.includes(id));
  assert.doesNotMatch(list.output, /PRIVATE|printf|AGENTS/);
  const detail = await run(branch, `pictx inspect ${id}`);
  assert.equal(JSON.parse(detail.output).id, id);
  const sibling = open().createBranchedSession(pair.parentId!)!;
  assert.match((await run(sibling, `pictx inspect ${id}`)).output, /Unknown or protected/);
  assert.match((await run(fork(), 'pictx verify')).output, /verify: 1 eligible/);
  assert.match((await run(fork(), 'pictx status')).output, /status: 1 eligible/);
  assert.match((await run(fork(), 'pictx list; echo NOT_EXECUTED')).output, /standalone Bash/);
  assert.equal(open(branch).getBranch().filter(e => e.type === 'custom' && e.customType === 'pi-hand:context').length, 0);
  const writes = [...flags, '--hand-proposals'];
  const target = fork();
  const records = () => open(target).getBranch().filter(e => e.type === 'custom' && e.customType === 'pi-hand:context');
  const proposal = (operation: string, yes = false, path = target) => run(path, `pictx ${operation}`, writes, 'PROPOSE', yes);
  const originalPresent = (r: Awaited<ReturnType<typeof run>>) => r.last.messages.some(m => m.role === 'tool' && m.content.includes('PRIVATE_RESULT'));
  const readonly = await run(target, `pictx exclude ${id}`, flags, 'READ_ONLY', true);
  assert.equal(readonly.previews.length, 0);
  const denied = await proposal(`exclude ${id}`);
  assert.equal(denied.previews.length, 1, JSON.stringify(denied));
  assert.ok(originalPresent(denied));
  assert.equal(records().length, 0);
  const accepted = await proposal(`exclude ${id}`, true);
  assert.equal(accepted.previews.length, 1);
  assert.ok(!originalPresent(accepted));
  assert.equal(records().length, 1);
  assert.ok(accepted.notes.some(n => n.includes('Model context saved')));
  assert.equal((await proposal(`exclude ${id}`, true)).previews.length, 0);
  assert.ok(originalPresent(await proposal(`restore ${id}`, true)));
  const summary = await proposal(`summarize ${id} Replaced output`, true);
  assert.match(summary.previews[0]!, /Replaced output/);
  assert.ok(summary.last.messages.some(m => m.content === '[Model summary of Bash output] Replaced output'));
  assert.equal(records().length, 3);
  assert.ok(originalPresent(await proposal(`restore ${id}`, true)));
  await run(target, undefined, writes, '/hand context undo', true);
  const undone = await proposal(`restore ${id}`, true);
  assert.equal(undone.previews.length, 0);
  assert.ok(undone.last.messages.some(m => m.content === '[Model summary of Bash output] Replaced output'));
  assert.equal(records().length, 5);
  for (const mode of ['match', 'revoke', 'scope']) {
    const path = fork();
    const op = mode === 'scope' ? `summarize ${id} not delegated` : `exclude ${id}`;
    const result = await run(path, `pictx ${op}`, writes, 'ACTIVE', false, {id, revoke:mode==='revoke'});
    assert.ok(result.notes.some(n=>n.includes('One exclusion granted')), JSON.stringify(result.notes));
    assert.equal(result.previews.length, mode === 'match' ? 1 : 2);
    assert.equal(originalPresent(result), mode !== 'match');
    const edits = open(path).getBranch().flatMap(e=>e.type==='custom' && e.customType==='pi-hand:context' ? [e.data] : []);
    assert.equal(edits.length, mode === 'match' ? 1 : 0);
    if (mode === 'match') assert.equal((edits[0] as {authorization:string}).authorization, 'delegated');
  }
  const rejected = fork();
  fixture.rejectAt = requests.length + 2;
  const failure = await run(rejected, `pictx exclude ${id}`, writes, 'ACTIVE', false, { id });
  fixture.rejectAt = undefined;
  assert.equal(failure.errors, 1);
  assert.ok(!originalPresent(failure));
  assert.ok(failure.notes.some(n => n.includes('(delegated)')));
  await run(rejected, undefined, writes, '/hand context undo', true);
  assert.ok(originalPresent(await run(rejected, undefined, writes, 'AFTER_UNDO')));
  const original = failure.first.messages;
  const projected = failure.last.messages.slice(0, -2); // omit the new proposal and its receipt
  const idx = original.findIndex(m => m.role === 'tool' && m.content.includes('PRIVATE_RESULT'));
  assert.ok(idx > 0);
  assert.deepEqual(projected, [...original.slice(0, idx - 1), ...original.slice(idx + 1)]);
  const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));
  console.log(`Delegated exclusion removed ${bytes(original) - bytes(projected)} serialized bytes; provider rejection and undo passed`);
  console.log('Confirmed projection: denial, approval, resume, restore and summary passed');
  console.log('pictx: discovery, unchanged tools, disabled Bash, resume and sibling isolation passed');
} finally { server.stop(true); await rm(home, {recursive:true,force:true}); }
