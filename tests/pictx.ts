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
async function run(path: string, command?: string, extras = flags, message = 'MORE') {
  const events: Event[] = [];
  const rpc = connect({ bin: pi!, cwd, env, args: ['--no-extensions', '--no-mcp', '--provider', 'localtest',
    '--model', 'fixture', '--session', path, ...extras] }, e => events.push(e));
  const running = rpc.run();
  try {
    const start = requests.length;
    fixture.bashCall = command ? { command, description: 'Inspect data' } : undefined;
    fixture.repeat = start + 1;
    rpc.send({ type: 'prompt', message });
    const deadline = Date.now() + 8000;
    for (;;) {
      assert.ok(Date.now() < deadline, 'RPC timeout');
      const e = events.shift();
      if (!e) { await Bun.sleep(10); continue; }
      if (e.type === 'extension_error' || (e.type === 'response' && !e.success)) throw new Error(e.error);
      if (e.type === 'agent_settled') break;
    }
    const calls = requests.slice(start);
    assert.equal(calls.length, command ? 2 : 1);
    return { first: calls[0]!, last: calls.at(-1)!, output: calls.at(-1)!.messages.at(-1)!.content };
  } finally { rpc.close(); await running; }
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
  console.log('pictx: discovery, unchanged tools, disabled Bash, resume and sibling isolation passed');
} finally { server.stop(true); await rm(home, {recursive:true,force:true}); }
