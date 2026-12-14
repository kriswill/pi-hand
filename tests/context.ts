// Real Pi RPC, disposable session and a loopback-only provider.
import { SessionManager } from '@earendil-works/pi-coding-agent';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connect, type Event } from '../tui/rpc.ts';
import { configure, fixture, pi, requests, server } from './fixture.ts';

const home = await mkdtemp(join(tmpdir(), 'pi-hand-context-'));
const agent = join(home, 'agent');
const cwd = join(home, 'project');
const env = { HOME: home, TMPDIR: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1' };
const session = join(home, 'test.jsonl');
const probe = join(home, 'probe.ts');
async function client(path: string, test: (prompt: (text: string, confirm?: boolean) => Promise<string>) => Promise<void>) {
  const events: Event[] = [];
  const rpc = connect({ bin: pi!, cwd, env, args: ['--no-extensions', '--no-mcp', '--provider', 'localtest',
    '--model', 'fixture', '--session', path, '-e', probe] }, e => events.push(e));
  const running = rpc.run();
  async function prompt(text: string, confirm = false) {
    const id = rpc.send({ type: 'prompt', message: text });
    const limit = Date.now() + 8000;
    const notes: string[] = [];
    let acknowledged = false, done = false;
    while (Date.now() < limit) {
      const e = events.shift();
      if (!e) { await Bun.sleep(10); continue; }
      if (e.type === 'extension_error') throw new Error(e.error);
      if (e.type === 'extension_ui_request') {
        if (e.method === 'notify') notes.push(e.message);
        if (e.method === 'confirm') rpc.send({ type: 'extension_ui_response', id: e.id, confirmed: confirm });
      }
      if (e.type === 'compaction_end') notes.push(`compacted ${e.reason} retry=${e.willRetry} ok=${!!e.result}`);
      if (e.type === 'agent_settled') done = true;
      if (e.type === 'response' && e.id === id) {
        if (!e.success) throw new Error(e.error);
        assert.equal(e.command, 'prompt');
        acknowledged = true;
        if (text.startsWith('/')) { assert.equal(e.data.disposition, 'handled'); done = true; }
      }
      if (done && acknowledged) return notes.join('\n');
    }
    throw new Error(`Timed out: ${text}`);
  }
  try { await test(prompt); } finally { rpc.close(); await running; }
}

try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(cwd, 'AGENTS.md'), 'PROJECT_MARK');
  await writeFile(probe, `import { isDeepStrictEqual } from 'node:util';
    export default function (pi) {
      pi.on('context', ({ messages }, ctx) => {
        const visible = ctx.sessionManager.buildSessionProjection().messages.filter(m => m.role !== 'system');
        ctx.ui.notify('mapping ' + messages.length + '/' + visible.length + ' ' + isDeepStrictEqual(messages,visible));
      });
    }`);
  fixture.bashCall = { command: "echo run >> counter; printf '%s%s' RESULT_ MARK", description: 'Show sample result' };
  const cmd = '/hand context';
  let id = '';
  const wire = () => requests.at(-1)!.messages;
  const raw = () => readFile(session, 'utf8');
  await client(session, async prompt => {
    assert.match(await prompt('FIRST_MARK'), /mapping 1\/1 true\nmapping 3\/3 true/);
    assert.match(await prompt(cmd), /0 eligible/);
    assert.match(await prompt('SECOND_MARK ' + 'older '.repeat(200)), /mapping 5\/5 true/);
    const list = await prompt(cmd);
    id = list.match(/(\w+)  assistant  Bash pair/)![1]!;
    assert.ok(!list.includes('RESULT_MARK'));
    assert.match(await prompt(`${cmd} inspect ${id}`), /output bytes/);
    assert.match(await prompt(`${cmd} exclude bad`, true), /Protected/);
    const before = await raw();
    assert.match(await prompt(`${cmd} exclude ${id}`), /cancelled/);
    assert.equal(await raw(), before);
    assert.match(await prompt(`${cmd} exclude ${id}`, true), /saved: exclude/);
    assert.equal(requests.length, 3);
    assert.match(await prompt('THIRD_MARK'), /mapping 5\/7 false/);
    assert.deepEqual(wire().map(m => m.role), ['system','user','assistant','user','assistant','user']);
    const body = JSON.stringify(wire());
    for (const mark of ['PROJECT_MARK', 'FIRST_MARK', 'SECOND_MARK', 'THIRD_MARK']) assert.ok(body.includes(mark));
    assert.doesNotMatch(body, /RESULT_MARK|pi-hand:context|tool_calls/);
    assert.ok((await raw()).startsWith(before));
  });
  const open = () => SessionManager.open(session, home, cwd);
  const branch = open().getBranch();
  const edit = branch.find(e => e.type === 'custom' && e.customType === 'pi-hand:context')!;
  const sibling = open().createBranchedSession(edit.parentId!)!;
  const inherited = open().createBranchedSession(edit.id)!;
  await client(sibling, async prompt => {
    assert.match(await prompt('SIBLING'), /true/);
    assert.ok(wire().some(m => m.role === 'tool' && m.content.includes('RESULT_MARK')));
  });
  await client(inherited, async prompt => {
    assert.match(await prompt('INHERITED'), /false/);
    assert.ok(!wire().some(m => m.role === 'tool'));
  });
  await client(session, async prompt => {
    assert.match(await prompt('RESUME_MARK'), /mapping 7\/9 false/);
    fixture.failOnce = 400;
    const count = requests.length;
    await prompt('REJECTED_REQUEST');
    assert.equal(requests.length, count + 1, 'a rejected projection must not cause a hidden replay');
    assert.match(await prompt(`${cmd} restore ${id}`, true), /saved: restore/);
    await prompt('RECOVERY_MARK');
    assert.ok(wire().some(m => m.role === 'tool'));
    assert.match(await prompt(`${cmd} exclude ${id}`, true), /saved: exclude/);
    assert.match(await prompt(`${cmd} summarize ${id} SAMPLE_SUMMARY`, true), /saved: summary/);
    await prompt('SUMMARY_MARK');
    assert.equal(wire().find(m => m.role === 'tool')?.content, '[Manual summary of Bash output] SAMPLE_SUMMARY');
    assert.match(await prompt(`${cmd} undo`, true), /saved: exclude/);
    await prompt('UNDO_MARK');
    assert.ok(!wire().some(m => m.role === 'tool'));
    assert.match(await prompt(`${cmd} restore ${id}`, true), /saved: restore/);
    assert.match(await prompt('RESTORE_MARK'), /true/);
    assert.deepEqual(wire().slice(0, requests[2]!.messages.length), requests[2]!.messages);
    assert.match(await prompt(`${cmd} exclude ${id}`, true), /saved: exclude/);
  });
  const first = branch.find(e => e.type === 'message' && e.message.role === 'user')!;
  open().appendCompaction('CHECKPOINT_MARK', first.id, 100);
  await client(session, async prompt => {
    assert.match(await prompt(cmd), /0 edits/);
    assert.match(await prompt('AFTER_CHECKPOINT'), /true/);
    assert.match(JSON.stringify(wire()), /CHECKPOINT_MARK/);
    assert.ok(wire().some(m => m.role === 'tool'));
  });
  open().appendCustomEntry('pi-hand:context', { v: 99, id, action: 'exclude' });
  await client(session, async prompt => {
    assert.match(await prompt('INVALID_MARK'), /invalid or stale/);
    assert.ok(wire().some(m => m.role === 'tool'));
    assert.match(await prompt(`${cmd} reset`, true), /reset to Pi projection/);
    assert.match(await prompt(`${cmd} verify`), /0 active/);
  });
  await configure(agent, false, 4096);
  await writeFile(join(agent, 'settings.json'), JSON.stringify({
    compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 64 },
  }));
  fixture.usage = true;
  fixture.reply = 'NORMAL_REPLY';
  fixture.summaryReply = 'SUMMARY_FIXTURE';
  const userTexts = (messages: typeof requests[number]['messages']) => messages
    .filter(m => m.role === 'user').map(({ content }) => Array.isArray(content)
      ? content.map(part => part.text).join('') : content);
  assert.ok(!fixture.bashCall.command.includes('RESULT_MARK'));
  for (const [reason, modified, words] of [
    ['threshold', true, 100], ['overflow', true, 100], ['overflow', false, 100], ['overflow', true, 5],
  ] as const) {
    const path = open().createBranchedSession(modified ? edit.id : edit.parentId!)!;
    await client(path, async prompt => {
      const start = requests.length;
      if (reason === 'threshold') fixture.nextInput = 3900;
      else fixture.failOnce = 'overflow';
      const latest = 'LATEST_MARK ' + 'word '.repeat(words) + 'END_MARK';
      const notes = await prompt(latest);
      const overflow = reason === 'overflow';
      assert.ok(notes.includes(`compacted ${reason} retry=${overflow} ok=true`), notes);
      assert.equal(notes.split('compacted ').length, 2);
      const batch = requests.slice(start);
      const primary = batch.filter(r => r.messages.some(m => m.role === 'system' &&
        JSON.stringify(m.content).includes('PROJECT_MARK')));
      assert.equal(primary.length, overflow ? 2 : 1, 'only overflow retries the primary request');
      const firstRequest = JSON.stringify(primary[0]!.messages);
      assert.equal(userTexts(primary[0]!.messages).at(-1), latest);
      assert.equal(firstRequest.includes('RESULT_MARK'), !modified);
      const summaries = batch.filter(r => !primary.includes(r)).flatMap(r => userTexts(r.messages));
      // Native compaction is not a redaction boundary: it reads the original result.
      assert.ok(summaries.some(s => s.includes('RESULT_MARK')));
      if (overflow) {
        const retry = userTexts(primary[1]!.messages);
        assert.ok(retry.some(s => s.includes('SUMMARY_FIXTURE')));
        if (words === 5) assert.equal(retry.at(-1), latest);
        else {
          assert.ok(summaries.some(s => s.includes(latest)));
          assert.equal(retry.length, 1);
          assert.ok(!retry[0]!.includes('LATEST_MARK'));
        }
      }
      assert.match(await prompt(`${cmd} verify`), /0 active/);
      assert.match(await prompt('AFTER_AUTO'), /true/);
      const next = JSON.stringify(wire());
      for (const mark of ['PROJECT_MARK', 'SUMMARY_FIXTURE', 'AFTER_AUTO']) assert.ok(next.includes(mark));
      if (!overflow || words === 5) assert.ok(userTexts(wire()).includes(latest));
      console.log(`Auto ${reason}: edited=${modified}, latest=${words} words, primary requests=${primary.length}`);
    });
  }
  assert.equal(await readFile(join(cwd, 'counter'), 'utf8'), 'run\n');
  console.log('Context: mapping, cancellation, exclude, resume, forks, summary, undo, restore, checkpoint and fallback passed.');
} finally {
  server.stop(true);
  await rm(home, { recursive: true, force: true });
}
