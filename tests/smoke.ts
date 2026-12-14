// Exercise the installed Pi CLI and its actual serialized request, not a mock ExtensionAPI.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { headTail } from '../src/head-tail.ts';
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
  tools?: { function: { name: string; parameters: { required: string[] } } }[];
};
const requests: RequestBody[] = [];
let bashCall: { command: string; description?: string; timeout?: number } | undefined;
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(req) {
    if (req.method !== 'POST' || new URL(req.url).pathname !== '/v1/chat/completions') {
      return new Response(null, { status: 404 });
    }
    requests.push((await req.json()) as RequestBody);
    const call = bashCall && requests.length === 1;
    const tool = {
      index: 0, id: 'call_fixture', type: 'function',
      function: { name: 'bash', arguments: JSON.stringify(bashCall) },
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
  assert.equal(requests.length, bashCall ? 2 : 1);
  const body = requests[0]!;
  const prompt = body.messages
    .filter((m) => ['system', 'developer'].includes(m.role))
    .map((m) => m.content)
    .join('\n');
  assert.ok(prompt.includes('PROJECT_MARK'), 'missing AGENTS.md');
  assert.ok(prompt.includes('APPEND_MARK'), 'missing appended prompt');
  return { prompt, tools: body.tools?.map((t) => t.function.name) ?? [] };
}
function toolText() {
  const results = requests[1]!.messages.filter((m) => m.role === 'tool');
  assert.equal(results.length, 1);
  return results[0]!.content;
}

async function handCall(root: string, args: NonNullable<typeof bashCall>) {
  bashCall = args;
  const profile = await probe('--no-extensions', '--tools', 'bash', '-e', root, '--hand');
  bashCall = undefined;
  assert.ok(profile.prompt.includes(PREAMBLE));
  assert.deepEqual(profile.tools, ['bash']);
  return toolText();
}

async function probeBash(root: string, log: string, exit: number, stockTail?: string) {
  await writeFile(join(cwd, 'fixture.log'), log);
  const command = `cat fixture.log; exit ${exit}`;
  if (stockTail) {
    bashCall = { command };
    await probe('--no-extensions', '--tools', 'bash');
    bashCall = undefined;
    const text = toolText();
    const marker = text.indexOf('\n\n[Showing ');
    assert.ok(marker > 0, `missing truncation notice: ${text.slice(-250)}`);
    assert.ok(text.slice(0, marker) === stockTail, `unexpected tail: ${marker} characters`);
    const notice = text.slice(marker);
    const path = notice.match(/Full output: (.+)\]/)?.[1];
    assert.ok(path && path.startsWith(`${home}/`), notice);
    assert.ok((await readFile(path, 'utf8')) === log, 'incomplete overflow file');
    assert.equal(notice.includes('Command exited with code'), exit !== 0);
    if (exit) assert.ok(notice.endsWith(`Command exited with code ${exit}`));
    console.log(`stock: ${log.length} -> ${marker} + ${notice.length} chars, exit ${exit}`);
  }
  const text = await handCall(root, { command, description: 'Print synthetic log' });
  const output = headTail(log);
  assert.ok(text.startsWith(output + '\n\n'), `unexpected output: ${text.slice(0, 120)}`);
  const footer = text.slice(output.length);
  assert.match(footer, new RegExp(`Exit code: ${exit} · [0-9.]+s$`));
  const file = footer.match(/Full output: (.+)/)?.[1];
  if (output !== log) {
    assert.ok(file && file.startsWith(`${home}/`));
    assert.ok((await readFile(file, 'utf8')) === log);
  } else assert.equal(file, undefined);
  console.log(`hand: ${Buffer.byteLength(log)} bytes -> ${Array.from(output).length} points, exit ${exit}`);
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
  await probe('--no-extensions', '--tools', 'bash');
  const stock = requests[0]!.tools;
  await probe('--no-extensions', '--tools', 'bash', '-e', root);
  assert.deepEqual(requests[0]!.tools, stock);
  const dev = await probe('--no-extensions', '--tools', 'bash', '-e', root, '--hand');
  assert.deepEqual(dev.tools, ['bash']);
  assert.ok(dev.prompt.includes(PREAMBLE));
  assert.ok(requests[0]!.tools![0]!.function.parameters.required.includes('description'));
  const custom = join(cwd, 'custom-bash.ts');
  await writeFile(custom, `
    import { Type } from 'typebox';
    export default function customBash(pi) {
      pi.registerTool({
        name: 'bash', label: 'Custom Bash', description: 'CUSTOM_BASH_MARK',
        parameters: Type.Object({ command: Type.String() }),
        async execute() { return { content: [{ type: 'text', text: 'CUSTOM_RESULT' }] }; },
      });
    }
  `);
  bashCall = { command: 'printf stock' };
  const thirdParty = await probe('--no-extensions', '--tools', 'bash', '-e', custom, '-e', root, '--hand');
  bashCall = undefined;
  assert.ok(thirdParty.prompt.includes(PREAMBLE));
  assert.deepEqual(thirdParty.tools, ['bash']);
  assert.equal(toolText(), 'CUSTOM_RESULT');
  const long = `BEGIN_MARK${'x'.repeat(60000)}END_MARK`;
  await probeBash(root, long, 7, long.slice(-51200));
  const lines = `BEGIN_MARK\n${'row\n'.repeat(2200)}END_MARK`;
  await probeBash(root, lines, 0, lines.split('\n').slice(-2000).join('\n'));
  await probeBash(root, `BEGIN_MARK${'🐈猫'.repeat(45000)}END_MARK`, 0);
  await writeFile(join(agent, 'settings.json'), JSON.stringify({
    shellCommandPrefix: 'printf x >> invocations; export FIXTURE_MARK=prefix',
  }));
  const short = await handCall(root, {
    description: 'Check shell settings', command: 'printf "%s:%s" "$FIXTURE_MARK" "$PI_MODEL" >&2',
  });
  assert.match(short, /^prefix:fixture\n\nExit code: 0/);
  const timeout = await handCall(root, {
    description: 'Exercise timeout', command: 'printf ready; sleep 5', timeout: 0.2,
  });
  assert.match(timeout, /^ready\n\nCommand timed out after 0.2 seconds/);
  await handCall(root, { command: 'printf invalid' });
  await handCall(root, { description: 'Invalid timeout', command: 'printf invalid', timeout: 3601 });
  assert.equal(await readFile(join(cwd, 'invocations'), 'utf8'), 'xx');
  console.log(
    'Pi CLI: local install, defaults, --hand, constraints, removal and one-shot loading passed.',
  );
} finally {
  server.stop(true);
  await rm(home, { recursive: true, force: true });
}
