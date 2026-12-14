// Drive the actual standalone executable and Pi through an isolated tmux server.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { configure, fixture, pi, requests, server } from './fixture.ts';

const home = await mkdtemp(join(tmpdir(), 'hand-client-'));
const cwd = join(home, 'project');
const agent = join(home, 'agent');
const socket = join(home, 'tmux');
const client = join(import.meta.dir, '..', 'pi-hand');
const env = { CLIENT: client, HOME: home, TMPDIR: home, PATH: dirname(pi!) + delimiter + process.env.PATH, PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: '1', LANG: 'C.UTF-8', SHELL: Bun.which('bash')! };
function tmux(...args: string[]) {
  const p = Bun.spawnSync(['tmux', '-S', socket, '-f', '/dev/null', ...args], { cwd, env });
  if (p.exitCode) throw new Error(p.stderr.toString());
  return p.stdout.toString();
}
function restart(command: string) {
  tmux('respawn-pane', '-k', '-c', cwd, `${command}; echo EXIT=$?; exec bash --norc`);
}
const keys = (...args: string[]) => tmux('send-keys', ...args);
async function waitFor(text: string, absent = false) {
  const deadline = Date.now() + 8000;
  let pane = '';
  while (Date.now() < deadline) {
    pane = tmux('capture-pane', '-p');
    if (pane.includes(text) !== absent) return pane;
    await Bun.sleep(50);
  }
  throw new Error(`Expected ${absent ? 'no ' : ''}${text}:\n${pane}`);
}
async function click(text: string) {
  const pane = await waitFor(text);
  const row = pane.split('\n').findIndex(line => line.includes(text)) + 1;
  tmux('send-keys', '-l', `\x1b[<0;10;${row}M\x1b[<0;10;${row}m`);
}
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const launch = '"$CLIENT" --hand-feedback --provider localtest --model fixture --no-mcp --session "$HOME/test.jsonl"';
try {
  await mkdir(cwd);
  await mkdir(join(agent, 'extensions'), { recursive: true });
  await configure(agent, true);
  fixture.usage = true;
  await writeFile(join(cwd, 'pixel.png'), Buffer.from(png, 'base64'));
  await writeFile(join(agent, 'extensions', 'test.ts'), `export default function(pi) {
    pi.registerCommand('oops', { description: 'Throw', handler: async () => {
      throw new Error('Fixture extension failed');
    }});
    pi.registerCommand('replace', { description: 'Switch', handler: async (_, ctx) => {
      await ctx.newSession();
    }});
    pi.on('session_before_switch', async () => { await new Promise(r => setTimeout(r, 250)); });
    pi.registerCommand('question', { description: 'Fixture question', handler: async (_, ctx) => {
      const confirmed = await ctx.ui.confirm('Synthetic confirmation', 'Continue?');
      ctx.ui.notify(confirmed ? 'Accepted fixture' : 'Declined fixture');
    }});
  }`);
  tmux('new-session', '-d', '-x', '106', '-y', '46', `${launch}; echo EXIT=$?; exec bash --norc`);
  await waitFor('fixture · off');
  await waitFor('Starting Pi', true);
  assert.equal(requests.length, 0);
  keys('/question', 'Enter');
  await waitFor('Synthetic confirmation');
  keys('Escape');
  await waitFor('Declined fixture');
  await waitFor('Loading session', true);
  keys('  /question argument', 'Enter');
  await waitFor('Synthetic confirmation');
  keys('yes', 'Enter');
  await waitFor('Accepted fixture');
  await waitFor('Loading session', true);
  keys('/oops', 'Enter');
  await waitFor('Fixture extension failed');
  await waitFor('Loading session', true);
  assert.equal(requests.length, 0);
  keys('/image pixel.png', 'Enter');
  await waitFor('Attached: pixel.png');
  keys('/image missing.png', 'Enter');
  await waitFor('Attached: pixel.png', true);
  keys('/image pixel.png', 'Enter');
  await waitFor('Attached: pixel.png');
  assert.equal(requests.length, 0);
  keys('/status', 'Enter');
  const cold = await waitFor('no usage reported');
  assert.ok(cold.includes('fixture · off · localtest') && cold.includes('Attached: pixel.png'));
  assert.match(cold, /Credentials +configured/);
  assert.ok(!cold.includes('fixture-only'));
  assert.equal(requests.length, 0);
  fixture.bashCall = { description: 'Read a sample', command: 'printf TOOL_OUTPUT' };
  fixture.intro = 'I will read a sample.';
  fixture.reply = 'Example:\n```sh\n' + 'echo hi\n'.repeat(14) + 'echo END_SCRIPT\n```\n\nVisible conclusion.';
  keys('show the sample', 'Enter');
  const done = await waitFor('Worked for');
  assert.ok(!done.includes('TOOL_OUTPUT') && !done.includes('END_SCRIPT'));
  assert.ok(done.includes('Visible conclusion.'));
  assert.ok(done.includes('image/png') && done.includes('click to expand'));
  assert.equal(requests.length, 2);
  assert.ok(JSON.stringify(requests[0]!.messages).includes(png));
  assert.match(requests[1]!.messages.find(m => m.role === 'tool')!.content, /TOOL_OUTPUT/);
  keys('/status', 'Enter');
  const priced = await waitFor('in 200 (70.0% cached) · out 24 · ~$0.00038');
  assert.match(priced, /model calls 2 · tool calls 1/);
  assert.equal(requests.length, 2);
  assert.match(requests[1]!.messages.at(-1)!.content, /\[pi-hand: context ~\d+\/100000 tokens\]$/);
  await click('Read a sample');
  const expanded = await waitFor('TOOL_OUTPUT');
  assert.ok(!expanded.includes('END_SCRIPT') && !expanded.includes('[pi-hand: context'));
  await click('Read a sample');
  await waitFor('TOOL_OUTPUT', true);
  await click('click to expand');
  assert.ok(!(await waitFor('END_SCRIPT')).includes('TOOL_OUTPUT'));
  keys('C-o');
  await waitFor('TOOL_OUTPUT');
  keys('C-o');
  await waitFor('END_SCRIPT', true);
  tmux('resize-window', '-x', '56');
  await waitFor('Read a sample');
  tmux('resize-window', '-x', '106');
  keys('/hand stats', 'Enter');
  const stats = (await waitFor('Session branch')).replace(/\s+/g, ' ');
  assert.ok(stats.includes('in 30 · read 70 (70.0%) · write 0 · out 12 · cost ~$0.00019'));
  assert.match(stats, /Run stop · [\d.]+s wall · prompts 1 · calls 2 .*tools 1/);
  assert.ok(stats.includes('in 60 · read 140 (70.0%) · write 0 · out 24 · cost ~$0.00038'));
  await waitFor('Loading session', true);
  keys('C-d');
  await waitFor('EXIT=0');
  restart(launch);
  await waitFor('Read a sample');
  assert.equal(requests.length, 2, 'resume executed another request');
  keys('/hand stats', 'Enter');
  const resumed = (await waitFor('Run · not observed')).replace(/\s+/g, ' ');
  assert.ok(resumed.includes('Session branch · prompts 1 · calls 2'));
  assert.ok(resumed.includes('out 24 · cost ~$0.00038'));
  assert.equal(requests.length, 2);
  await waitFor('Loading session', true);
  keys('/replace', 'Enter');
  await waitFor('Read a sample', true);
  await waitFor('Loading session', true);
  keys('/new', 'Enter', 'not submitted', 'Enter');
  await waitFor('not submitted');
  await waitFor('Loading session', true);
  assert.equal(requests.length, 2);
  keys('C-c');
  requests.length = 0;
  fixture.bashCall = { command: 'sleep 5', description: 'Wait to be interrupted' };
  keys('abort this', 'Enter');
  await waitFor('Running…');
  keys('/status', 'Enter');
  await waitFor('model calls 1 · tool calls 1');
  assert.equal(requests.length, 1);
  keys('Escape');
  await waitFor('Interrupted after');
  keys('C-d');
  await waitFor('EXIT=0');
  for (const follow of [false, true]) {
    requests.length = 0;
    fixture.reply = 'All done';
    fixture.bashCall = { command: 'sleep 1', description: 'Testing queued messages' };
    restart(launch);
    await waitFor('fixture · off');
    await waitFor('Starting Pi', true);
    keys('start a task', 'Enter');
    await waitFor('Running…');
    const queued = follow ? 'my follow up' : 'my steering';
    keys(queued, follow ? 'M-Enter' : 'Enter');
    await waitFor('1 queued');
    await waitFor('Worked for');
    assert.ok(JSON.stringify(requests.at(-1)?.messages).includes(queued));
    assert.ok(!JSON.stringify(requests.at(-1)?.messages).includes('[pi-hand: context'));
    keys('C-d');
    await waitFor('EXIT=0');
  }
  requests.length = 0;
  fixture.bashCall = undefined;
  restart(launch + ' --tools read');
  await waitFor('fixture · off');
  await waitFor('Starting Pi', true);
  keys('no tools task', 'Enter');
  await waitFor('Worked for');
  assert.equal(requests[0]?.tools?.length ?? 0, 0);
  keys('C-d');
  await waitFor('EXIT=0');
  requests.length = 0;
  fixture.intro = undefined;
  fixture.bashCall = { command: 'printf ORIGINAL_MARK', description: 'Report marker' };
  restart(launch.replace('--session "$HOME/test.jsonl"', '--no-session'));
  await waitFor('fixture · off');
  await waitFor('Starting Pi', true);
  keys('first task', 'Enter');
  await waitFor('Worked for');
  fixture.reply = 'Second task finished';
  keys('second task', 'Enter');
  await waitFor('Second task finished');
  keys('/hand context', 'Enter');
  const inventory = await waitFor('1 eligible');
  const pair = inventory.match(/(\w+) +assistant +Bash pair/)?.[1];
  assert.ok(pair);
  await waitFor('Loading session', true);
  keys('/hand context exclude ' + pair, 'Enter');
  await waitFor('Type yes to confirm');
  keys('yes', 'Enter');
  await waitFor('Context saved: exclude');
  await waitFor('Loading session', true);
  assert.equal(requests.length, 3);
  fixture.reply = 'Third task finished';
  keys('third task', 'Enter');
  await waitFor('Third task finished');
  assert.ok(!JSON.stringify(requests.at(-1)?.messages).includes('ORIGINAL_MARK'));
  keys('C-o');
  await waitFor('ORIGINAL_MARK');
  keys('C-d');
  await waitFor('EXIT=0');
  requests.length = 0;
  fixture.reply = 'Ready for review';
  restart(launch.replace('--session "$HOME/test.jsonl"', '--no-session --hand-pictx --hand-proposals --hand-strategy instructed'));
  await waitFor('fixture · off');
  await waitFor('Starting Pi', true);
  keys('sample', 'Enter');
  await waitFor('Ready for review');
  assert.match(JSON.stringify(requests[0]?.messages[0]), /At task boundaries/);
  fixture.reply = 'Target available';
  keys('more', 'Enter');
  await waitFor('Target available');
  keys('/hand context', 'Enter');
  const target = (await waitFor('1 eligible')).match(/(\w+) +assistant +Bash pair/)?.[1];
  assert.ok(target);
  await waitFor('Loading session', true);
  const summary = 'BEGIN_MARK ' + 'x'.repeat(480) + ' END_MARK';
  assert.equal(summary.length, 500);
  fixture.bashCall = { command: `pictx summarize ${target} ${summary}`, description: 'Suggest shorter output' };
  const resize = (width: number, height: number) => tmux('resize-window', '-x', String(width), '-y', String(height));
  resize(60, 14);
  fixture.reply = 'Cancellation checked';
  fixture.repeat = requests.length + 1;
  keys('suggest', 'Enter');
  await waitFor('Resize');
  const beforeApproval = requests.length;
  keys('yes', 'Enter');
  await Bun.sleep(150);
  const clippedPane = await waitFor('Resize');
  assert.ok(!clippedPane.includes('Type yes to confirm'));
  assert.equal(requests.length, beforeApproval);
  keys('Escape');
  await waitFor('Cancellation checked');
  assert.ok(requests.at(-1)!.messages.some(m => m.role === 'tool' && m.content.includes('ORIGINAL_MARK')));
  fixture.reply = 'Approval checked';
  fixture.repeat = requests.length + 1;
  keys('suggest again', 'Enter');
  await waitFor('Resize');
  resize(80, 24);
  const review = await waitFor('BEGIN_MARK');
  assert.match(review, /Type yes\s+to confirm/);
  assert.match(review, /summary \w+ \+ \w+\?/);
  for (const text of ['Model proposal: summary', target, 'Replace output with model summary', 'BEGIN_MARK', 'END_MARK'])
    assert.ok(review.includes(text), `Missing ${text} in ${review}`);
  resize(60, 14);
  await waitFor('Resize');
  keys('yes');
  resize(80, 24);
  await waitFor('BEGIN_MARK');
  await waitFor('Esc to cancel');
  keys('yes', 'Enter');
  await waitFor('Approval checked');
  assert.ok(requests.at(-1)!.messages.some(m => m.content === '[Model summary of Bash output] ' + summary));
  resize(106, 46);
  keys('C-d');
  await waitFor('EXIT=0');
  fixture.repeat = undefined;
  restart('"$CLIENT" --demo');
  const demo = await waitFor('Worked for');
  assert.ok(demo.includes('408x116') && demo.includes('Check the sample report'));
  keys('/status', 'Enter');
  const panel = await waitFor('in 200 (70.0% cached) · out 24 · cost unknown');
  assert.match(panel, /0 MCP registered at start/);
  keys('C-d');
  await waitFor('EXIT=0');
  // Synthetic RPC-only paths: deliberately rejected preflight and a stalled shutdown.
  await writeFile(join(home, 'pi'), `#!/usr/bin/env bun
process.on('SIGTERM', () => {});
setInterval(() => {}, 1000);
let branch = 'old view';
let stateReads = 0;
for await (const line of console) {
  if (!line.trim()) continue;
  const c = JSON.parse(line);
  const send = o => console.log(JSON.stringify(o));
  if (c.type === 'prompt' && c.message.startsWith('/branch')) {
    branch = c.message === '/branch fail' ? 'fail' : 'new view';
    send({type:'response', command:c.type, id:c.id, success:true, data:{disposition:'handled'}});
  } else if (c.type === 'get_messages' && branch === 'fail') {
    send({type:'response', command:c.type, id:c.id, success:false, error:'History unavailable'});
  } else if (c.type === 'prompt' && branch === 'fail') {
    send({type:'extension_error', event:'test', error:'UNEXPECTED_SUBMISSION'});
  } else if (c.type === 'prompt') {
    setTimeout(() => send({type:'response', command:c.type, id:c.id, success:false, error:'Rejected fixture'}), 400);
  } else {
    const data = {sessionId:'one', model:{id:'probe',input:['image']}, commands:[{name:'branch'}], messages:[{role:'user',content:branch}], thinkingLevel:'off'};
    if (c.type === 'get_state' && ++stateReads === 2) data.model = {id:'updated',provider:'test'};
    if (c.type === 'get_session_stats') Object.assign(data, {tokens:{input:1,cacheRead:0,cacheWrite:0,output:1}, assistantMessages:1,toolCalls:0});
    send({type:'response', command:c.type, id:c.id, success:true, data});
    if (c.type === 'get_commands') {
      send({type:'thinking_level_changed',level:'high'});
      send({type:'auto_retry_end',success:false,finalError:'Retries failed'});
      send({type:'compaction_end',errorMessage:'Compaction failed'});
    }
  }
}`, {mode: 0o700});
  restart('PATH="$HOME:$PATH" "$CLIENT"');
  await waitFor('probe · high');
  await waitFor('Retries failed');
  await waitFor('Compaction failed');
  await waitFor('old view');
  keys('/status', 'Enter');
  await waitFor('updated · off · test');
  keys('/branch change', 'Enter');
  assert.ok(!(await waitFor('new view')).includes('old view'));
  await waitFor('Loading session', true);
  keys('/image pixel.png', 'Enter');
  await waitFor('Attached: pixel.png');
  keys('recover this draft', 'Enter', 'newer text');
  const rejection = await waitFor('Rejected fixture');
  assert.ok(rejection.includes('newer text'));
  keys('C-c', '/recover', 'Enter');
  await waitFor('restored image');
  await waitFor('recover this draft');
  keys('C-c', '/branch fail', 'Enter');
  await waitFor('History unavailable');
  keys('blocked text', 'Enter');
  const blocked = await waitFor('Press Enter again when ready');
  assert.ok(!blocked.includes('UNEXPECTED_SUBMISSION') && blocked.includes('blocked text'));
  keys('C-c', 'C-d');
  await waitFor('forced exit');
  await waitFor('EXIT=1');
  console.log('RPC client: dialogs, images, clicks, resume, abort, queueing, disabled tools and demo passed.');
} finally {
  try { tmux('kill-server'); } catch { /* not started */ }
  server.stop(true);
  await rm(home, { recursive: true, force: true });
}
