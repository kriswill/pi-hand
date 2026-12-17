import { spawn } from 'node:child_process';
import type { JsonAgentSessionEvent, RpcCommand, RpcExtensionUIRequest, RpcExtensionUIResponse,
  RpcResponse } from '@earendil-works/pi-coding-agent';
import { join } from 'node:path';

export type Event = JsonAgentSessionEvent | RpcExtensionUIRequest | RpcResponse
  | { type: 'extension_error'; event: string; error: string };
export type Options = { entry?: string; workspace?: boolean; args: string[]; cwd: string; env: NodeJS.ProcessEnv; bin: string };

export function connect(options: Options, receive: (event: Event) => void, fromProfile = false) {
  const extension = fromProfile ? [] : ['-e', join(import.meta.dirname,'..')];
  return rpcTransport({ ...options, args: [...extension,
    '--hand','--hand-client','--hand-review-v1',...options.args] }, receive);
}

export function rpcTransport(options: Options, receive: (event: Event) => void) {
  const [bin,...args] = [options.bin, ...(options.entry ? [options.entry] : []), '--mode', 'rpc', ...options.args] as const;
  const child = typeof Bun === 'undefined' ? nativeChild(bin,args,options) : Bun.spawn([bin,...args], {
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
    if ('flush' in child.stdin) child.stdin.flush();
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

// Windows distribution: Node drives Pi over raw pipes; no shell or cmd shim.
function nativeChild(bin:string,args:string[],options:Options) {
  const child=spawn(bin,args,{cwd:options.cwd,env:options.env,windowsHide:true,stdio:'pipe'});
  let failure:Error|undefined;
  child.on('error',error=>{failure=error;});
  child.stdin.on('error',error=>{failure=error;});
  const exited=new Promise<number>(resolve=>child.once('close',code=>resolve(failure ? 1 : code??1)));
  return {stdin:child.stdin,stdout:child.stdout,stderr:child.stderr,exited,kill:(sig:NodeJS.Signals)=>child.kill(sig)};
}
