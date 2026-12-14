// Exercise the installed Pi CLI and its actual serialized request, not a mock ExtensionAPI.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { PREAMBLE } from '../src/profile.ts';

// Bun prepends node_modules/.bin, which contains the pinned SDK CLI. Test the host by default.
const hostPath = (process.env.PATH ?? '')
  .split(delimiter)
  .filter((dir) => !dir.endsWith('node_modules/.bin'))
  .join(delimiter);
const pi = process.env.PI_HAND_TEST_BIN ?? Bun.which('pi', { PATH: hostPath });
if (!pi) throw new Error('Install Pi on PATH or set PI_HAND_TEST_BIN to its absolute path.');
console.log(`Testing ${pi}`);

type RequestBody = {
  messages: { role: string; content: string }[];
  tools?: { function: { name: string } }[];
};
const requests: RequestBody[] = [];
let bashCommand: string | undefined;
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    if (req.method !== 'POST' || new URL(req.url).pathname !== '/v1/chat/completions') {
      return new Response(null, { status: 404 });
    }
    requests.push((await req.json()) as RequestBody);
    const call = bashCommand && requests.length === 1;
    const tool = {
      index: 0, id: 'call_fixture', type: 'function',
      function: { name: 'bash', arguments: JSON.stringify({ command: bashCommand }) },
    };
    const chunks = [
      { delta: { role: 'assistant', ...(call ? { tool_calls: [tool] } : { content: 'OK' }) }, finish_reason: null },
      { delta: {}, finish_reason: call ? 'tool_calls' : 'stop' },
    ].map((choice) =>
      JSON.stringify({
        id: 'test',
        object: 'chat.completion.chunk',
        model: 'fixture',
        created: 1,
        choices: [{ index: 0, ...choice }],
      }),
    );
    return new Response([...chunks, '[DONE]'].map((c) => `data: ${c}\n\n`).join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    });
  },
});
const home = await mkdtemp(join(tmpdir(), 'pi-hand-'));
const agent = join(home, 'agent');
const cwd = join(home, 'project');
async function run(...args: string[]) {
  const cmd = Bun.spawn([pi!, ...args], {
    cwd,
    env: { HOME: home, TMPDIR: home, PATH: process.env.PATH, PI_CODING_AGENT_DIR: agent, PI_OFFLINE: '1' },
    stdout: 'pipe',
    stderr: 'pipe',
    stdin: 'ignore',
    timeout: 15000,
  });
  const [code, out, err] = await Promise.all([
    cmd.exited,
    new Response(cmd.stdout).text(),
    new Response(cmd.stderr).text(),
  ]);
  assert.equal(code, 0, `${out}\n${err}`.slice(0, 500));
  return out;
}
async function probe(...args: string[]) {
  requests.length = 0;
  const out = await run(
    '--approve',
    '--no-session',
    '--no-mcp',
    '--provider',
    'localtest',
    '--model',
    'fixture',
    '--append-system-prompt',
    'APPEND_MARK',
    ...args,
    '-p',
    'hello',
  );
  assert.match(out, /OK/);
  assert.equal(requests.length, bashCommand ? 2 : 1);
  const body = requests[0]!;
  const prompt = body.messages
    .filter((m) => ['system', 'developer'].includes(m.role))
    .map((m) => m.content)
    .join('\n');
  assert.ok(prompt.includes('PROJECT_MARK'), 'missing AGENTS.md');
  assert.ok(prompt.includes('APPEND_MARK'), 'missing appended prompt');
  return { prompt, tools: body.tools?.map((t) => t.function.name) ?? [] };
}
async function probeBash(root: string, log: string, expected: string, exit: number) {
  await writeFile(join(cwd, 'fixture.log'), log);
  bashCommand = `cat fixture.log; exit ${exit}`;
  for (const hand of [false, true]) {
    const extra = hand ? ['-e', root, '--hand'] : [];
    const profile = await probe('--no-extensions', '--tools', 'bash', ...extra);
    assert.equal(profile.prompt.includes(PREAMBLE), hand);
    assert.deepEqual(profile.tools, ['bash']);
    const results = requests[1]!.messages.filter((m) => m.role === 'tool');
    assert.equal(results.length, 1);
    const text = results[0]!.content;
    const marker = text.indexOf('\n\n[Showing ');
    assert.ok(marker > 0, `missing truncation notice: ${text.slice(-250)}`);
    assert.ok(text.slice(0, marker) === expected, `unexpected tail: ${marker} characters`);
    const notice = text.slice(marker);
    const path = notice.match(/Full output: (.+)\]/)?.[1];
    assert.ok(path && path.startsWith(`${home}/`), notice);
    assert.ok((await readFile(path, 'utf8')) === log, 'incomplete overflow file');
    assert.equal(notice.includes('Command exited with code'), exit !== 0);
    if (exit) assert.ok(notice.endsWith(`Command exited with code ${exit}`));
    console.log(`${hand ? 'hand' : 'stock'}: ${log.length} -> ${marker} + ${notice.length} chars, exit ${exit}`);
  }
  bashCommand = undefined;
}
try {
  await mkdir(agent);
  await mkdir(cwd);
  await writeFile(join(cwd, 'AGENTS.md'), 'PROJECT_MARK');
  await writeFile(
    join(agent, 'models.json'),
    JSON.stringify({
      providers: {
        localtest: {
          baseUrl: `http://127.0.0.1:${server.port}/v1`,
          api: 'openai-completions',
          apiKey: 'fixture-only',
          models: [{ id: 'fixture', contextWindow: 100000, maxTokens: 1000 }],
        },
      },
    }),
  );
  const root = join(import.meta.dir, '..');
  await run('install', '-l', root);
  const ordinary = await probe();
  assert.ok(ordinary.tools.includes('read') && !ordinary.prompt.includes(PREAMBLE));
  const hand = await probe('--hand');
  assert.deepEqual(hand.tools, ['bash']);
  assert.ok(hand.prompt.includes(PREAMBLE), 'missing profile preamble');
  const explicit = await probe('--hand', '--tools', 'read', '--system-prompt', 'OPERATOR_MARK');
  assert.deepEqual(explicit.tools, []);
  assert.ok(explicit.prompt.includes('OPERATOR_MARK') && !explicit.prompt.includes(PREAMBLE));
  await run('remove', '-l', root, '--approve');
  const dev = await probe('--no-extensions', '--tools', 'bash', '-e', root, '--hand');
  assert.deepEqual(dev.tools, ['bash']);
  assert.ok(dev.prompt.includes(PREAMBLE));
  const long = `BEGIN_MARK${'x'.repeat(60000)}END_MARK`;
  await probeBash(root, long, long.slice(-51200), 7);
  const lines = `BEGIN_MARK\n${'row\n'.repeat(2200)}END_MARK`;
  await probeBash(root, lines, lines.split('\n').slice(-2000).join('\n'), 0);
  console.log(
    'Pi CLI: local install, defaults, --hand, constraints, removal and one-shot loading passed.',
  );
} finally {
  server.stop(true);
  await rm(home, { recursive: true, force: true });
}
