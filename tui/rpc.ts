import type { JsonAgentSessionEvent, RpcCommand, RpcExtensionUIRequest, RpcExtensionUIResponse,
  RpcResponse } from '@earendil-works/pi-coding-agent';
import { join } from 'node:path';

export type Event = JsonAgentSessionEvent | RpcExtensionUIRequest | RpcResponse
  | { type: 'extension_error'; event: string; error: string };
export type Options = { workspace?: boolean; args: string[]; cwd: string; env: NodeJS.ProcessEnv; bin: string };

export function connect(options: Options, receive: (event: Event) => void) {
  return rpcTransport({ ...options, args: ['-e', join(import.meta.dir,'..'),
    '--hand','--hand-client','--hand-review-v1',...options.args] }, receive);
}

export function rpcTransport(options: Options, receive: (event: Event) => void) {
  const child = Bun.spawn([options.bin, '--mode', 'rpc', ...options.args], {
    cwd: options.cwd, env: options.env, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
  });
  let seq = 0;
  let closing = false;
  let forced = false;
  let diagnostics = '';
  const errors = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) {
      diagnostics = (diagnostics + decoder.decode(chunk, { stream: true })).slice(-2000);
    }
  })();
  function send(command: RpcCommand | RpcExtensionUIResponse) {
    if (closing) return;
    const id = command.id ?? `hand-${++seq}`;
    child.stdin.write(JSON.stringify({ ...command, id }) + '\n');
    child.stdin.flush();
    return id;
  }
  function close() {
    if (closing) return;
    closing = true;
    child.stdin.end();
    const terminate = setTimeout(() => child.kill('SIGTERM'), 3000);
    // Pi allows the first termination signal during disposal to finish cleanup.
    const force = setTimeout(() => { forced = true; child.kill('SIGKILL'); }, 5000);
    void child.exited.then(() => { clearTimeout(terminate); clearTimeout(force); });
  }
  async function run() {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of child.stdout) {
        const lines = (buffer + decoder.decode(chunk, { stream: true })).split('\n');
        buffer = lines.pop()!;
        for (const line of lines) {
          if (line.trim() && !closing) receive(JSON.parse(line));
        }
      }
      const code = await child.exited;
      await errors;
      if (forced) throw new Error('Pi did not shut down in time; forced exit.');
      if (code !== 0 || !closing) throw new Error(`Pi exited (${code}): ${diagnostics.trim()}`);
    } finally {
      close();
      await child.exited;
    }
  }
  return { send, close, run };
}
