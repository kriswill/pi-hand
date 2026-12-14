// Compare scripted actions, not model decisions. All measurements use actual RPC request copies.
import { SessionManager } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { instruction, reminder } from '../src/context/strategy.ts';
import { configure, fixture, requests, server } from './fixture.ts';
import { rpcTurn } from './pictx-rpc.ts';

const home = await mkdtemp(join(tmpdir(), 'pi-hand-strategy-'));
const agent = join(home, 'agent'), cwd = join(home, 'project');
const env = { HOME: home, TMPDIR: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1' };
const flags = ['--hand-feedback', '--hand-pictx', '--hand-proposals'];
const pressure = ['--hand-strategy', 'pressure-aware'];
const instructed = ['--hand-strategy', 'instructed'];
const run = async (path: string, strategy: string[], inputs: number[], base = flags) => {
  const turn = await rpcTurn({ cwd, env, path, flags: [...base, ...strategy], inputs,
    message: 'Continue the build checks.', command: 'printf CHECK' });
  assert.equal(turn.errors + turn.dialogs, 0);
  const saved = await readFile(path, 'utf8');
  assert.ok(!saved.includes(reminder));
  for (const entry of SessionManager.open(path, home, cwd).getBranch()) {
    if (JSON.stringify(entry).includes(instruction)) {
      assert.ok(entry.type === 'message' && entry.message.role === 'system');
    }
    if (entry.type === 'custom' && entry.customType === 'pi-hand:context')
      assert.notEqual((entry.data as { origin?: string }).origin, 'model');
  }
  const first = turn.first.messages[0];
  for (const body of turn.calls) {
    assert.deepEqual(body.messages[0], first);
    assert.deepEqual(body.tools, turn.first.tools);
    assert.ok(!JSON.stringify(body.messages.slice(0, -1)).includes(reminder));
  }
  const results = turn.calls.slice(1).map(b => b.messages.at(-1)!.content);
  const estimates = results.map(s => Number(s.match(/context ~(\d+)/)?.[1]));
  const triggered = results.flatMap((s, i) => s.includes(reminder) ? [i] : []);
  return { ...turn, triggered, estimates };
};

try {
  await mkdir(agent); await mkdir(cwd); await configure(agent);
  fixture.usage = true;
  const path = join(home, 'seed.jsonl');
  await writeFile(join(cwd, 'log'), 'build data\n'.repeat(1400));
  await rpcTurn({ cwd, env, path, flags, command: 'cat log', message: 'Review the obsolete build.' });
  const base = SessionManager.open(path, home, cwd);
  const fork = () => base.createBranchedSession(base.getLeafId()!)!;
  const calibration = await run(fork(), [], [100]);
  // Use the measured tool-result overhead to hit the exact threshold on both builds.
  const offset = calibration.estimates[0]! - 100;
  const ramp = [69999, 70000, 74000, 60000, 70001, 59999, 71000, 58000, 72000];
  const inputs = ramp.map(n => n - offset);
  const count = requests.length;
  const compare = async (strategy: string[]) => {
    requests.length = count; // keep synthetic call IDs identical across sibling forks
    const result = await run(fork(), strategy, inputs);
    assert.deepEqual(result.estimates, ramp);
    const marked = strategy[1] === 'instructed';
    assert.deepEqual(result.triggered, strategy[1] === 'pressure-aware' ? [1, 6] : []);
    const bodies = result.calls.map(body => JSON.stringify(body).replace(/Exit code: 0 · [\d.]+s/g, 'Exit code: 0'));
    for (const body of bodies) assert.equal(body.split(instruction).length - 1, Number(marked));
    return bodies;
  };
  const passive = await compare([]);
  assert.deepEqual(await compare(['--hand-strategy', 'passive']), passive);
  for (const strategy of [instructed, pressure]) {
    const bodies = await compare(strategy);
    const cost = bodies.map((body, i) => {
      const clean = body.replace('\\n' + instruction, '').replace('; ' + reminder, '');
      assert.ok(clean === passive[i], `unrelated change at request ${i}`);
      return Buffer.byteLength(body) - Buffer.byteLength(clean);
    });
    console.log(`${strategy[1]} vs passive: ${cost.join(',')} bytes; total +${cost.reduce((a,b) => a+b)} bytes`);
    assert.ok(Math.max(...cost) <= 96);
  }
  const tiny = join(home, 'small.jsonl');
  assert.deepEqual((await run(tiny, pressure, [71000])).triggered, []);
  assert.deepEqual((await run(tiny, pressure, [71000])).triggered, []);
  for (const strategy of [pressure, instructed]) {
    for (const baseFlags of [['--hand-feedback'], ['--hand-pictx'], [...flags, '--no-approve'],
      [...flags, '--system-prompt', 'EXPLICIT'], [...flags, '--no-tools']]) {
      const result = await run(fork(), strategy, [71000], baseFlags);
      assert.deepEqual(result.triggered, []);
      assert.ok(!JSON.stringify(result.first).includes(instruction));
    }
  }
  for (const override of ['forceSystemPrompt', 'customPrompt']) {
    const late = join(home, override + '.ts');
    await writeFile(late, `export default pi => { pi.on('before_agent_start', event => {
      event.systemPromptOptions.${override} = 'LATE_OVERRIDE';
    }); };`);
    const result = await run(fork(), pressure, [71000], [...flags, '-e', late]);
    assert.match(JSON.stringify(result.last.messages[0]), /LATE_OVERRIDE/);
    assert.ok(result.estimates[0]! >= 70000);
    assert.deepEqual(result.triggered, []);
  }
  // Strategy selection cannot grant proposal permission, even when a reminder was delivered.
  const readOnly = fork();
  const discover = ['--hand-pictx', '--hand-feedback'];
  assert.deepEqual((await run(readOnly, pressure, [71000], discover)).triggered, [0]);
  const changed = fork();
  const target = base.getBranch().find(e => e.type === 'message' && e.message.role === 'assistant')!;
  const denied = await rpcTurn({ cwd, env, path: readOnly, flags: [...discover, ...pressure],
    message: 'Review this output.', command: `pictx exclude ${target.id}`, approve: true });
  assert.equal(denied.dialogs, 0);
  assert.ok(denied.last.messages.some(m => m.role === 'tool' && m.content.startsWith('build data')));
  await run(changed, [], [100]); // supersede the seeded user turn
  const manual = (message: string) => rpcTurn({ cwd, env, path: changed, flags, message, approve: true });
  assert.ok((await manual(`/hand context exclude ${target.id}`)).notes.some(n => n.includes('saved')));
  assert.deepEqual((await run(changed, pressure, [71000])).triggered, []);
  assert.ok((await manual('/hand context undo')).notes.some(n => n.includes('saved')));
  assert.deepEqual((await run(changed, pressure, [71000])).triggered, []);
} finally { server.stop(true); await rm(home, { recursive: true, force: true }); }
