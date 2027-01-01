import { parsePiEvent } from "./rpc-frame.ts";
import type { Writable } from "node:stream";
import { standaloneArgs } from "./launch.ts";
import { isPromise } from "node:util/types";
import { root } from "./layout.ts";
import { spawn } from "node:child_process";
import type {
  JsonAgentSessionEvent,
  RpcCommand,
  RpcExtensionUIRequest,
  RpcExtensionUIResponse,
  RpcResponse,
} from "@earendil-works/pi-coding-agent";
import { join } from "node:path";

export type Event =
  | JsonAgentSessionEvent
  | RpcExtensionUIRequest
  | RpcResponse
  | { type: "extension_error"; event: string; error: string };
export type Options = {
  runtimeArgs?: Array<string>;
  entry?: string;
  workspace?: boolean;
  telemetry?: boolean;
  devReload?: boolean;
  resumeId?: string;
  /** What to open as soon as the client takes commands. Gone once that is done. */
  open?: "resume" | "login" | undefined;
  args: Array<string>;
  cwd: string;
  env: NodeJS.ProcessEnv;
  bin: string;
};

export function connect(options: Options, receive: (event: Event) => void) {
  const args = standaloneArgs(options);
  const entry = join(
    root,
    options.devReload ? "scripts/dev-profile.ts" : "src/standalone.ts",
  );
  const rpc = rpcTransport(
    { ...options, args: ["-e", entry, ...args] },
    (event) => {
      // Expose exactly one /hand in the picker, never a same-named template or
      // the inactive profile copy. Only alias a registered extension command.
      if (
        event.type === "response" &&
        event.success &&
        event.command === "get_commands"
      ) {
        event.data.commands = event.data.commands
          .filter(
            (c) =>
              c.name !== "hand" &&
              (c.name !== "standalone-hand" || c.source === "extension"),
          )
          .map((c) =>
            c.name === "standalone-hand" ? { ...c, name: "hand" } : c,
          );
      }
      receive(event);
    },
  );
  return {
    ...rpc,
    send(command: RpcCommand | RpcExtensionUIResponse) {
      if (
        command.type === "prompt" &&
        /^\/hand(?=\s|$)/.test(command.message)
      ) {
        return rpc.send({
          ...command,
          message: "/standalone-hand" + command.message.slice(5),
        });
      }
      return rpc.send(command);
    },
  };
}

export class HandFlagConflict extends Error {
  static is(value: unknown): value is HandFlagConflict {
    return (
      typeof value === "object" &&
      value !== null &&
      Object.prototype.isPrototypeOf.call(this.prototype, value)
    );
  }
}

function launch(options: Options) {
  const [bin, ...args] = [
    options.bin,
    ...(options.runtimeArgs ?? []),
    ...(options.entry ? [options.entry] : []),
    "--mode",
    "rpc",
    ...options.args,
  ] as const;
  return typeof Bun === "undefined"
    ? nativeChild(bin, args, options)
    : Bun.spawn([bin, ...args], {
        // Piped RPC, not the interactive console: match nativeChild below.
        windowsHide: true,
        cwd: options.cwd,
        env: options.env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      });
}

type InputProcess = {
  stdin: {
    write(data: string): boolean | number | Promise<number>;
    flush?(): number | Promise<number>;
    end(): void | number | Promise<number> | Writable;
  };
  exited: Promise<number>;
  kill(signal: NodeJS.Signals): void;
};
export function channelForInput(child: InputProcess) {
  let seq = 0;
  let closing = false;
  let forced = false;
  // RPC sends return an ID synchronously. A rejected Bun pipe write is terminal:
  // close the child and surface the failure from run(), not an unhandled rejection.
  let writeFailed = false;
  function trackWrite(result: unknown) {
    if (isPromise(result)) {
      void result.catch(() => {
        writeFailed = true;
        close();
      });
    }
  }
  // The ID is created here, before the write. It does not mean Pi received the
  // command. No ID means the channel was already closing and wrote nothing.
  function send(command: RpcCommand | RpcExtensionUIResponse) {
    if (closing) {
      return;
    }
    const id = command.id ?? `hand-${++seq}`;
    trackWrite(child.stdin.write(JSON.stringify({ ...command, id }) + "\n"));
    trackWrite(child.stdin.flush?.());
    return id;
  }
  function close() {
    if (closing) {
      return;
    }
    closing = true;
    trackWrite(child.stdin.end());
    const terminate = setTimeout(() => child.kill("SIGTERM"), 3000);
    // Pi allows the first termination signal during disposal to finish cleanup.
    const force = setTimeout(() => {
      forced = true;
      child.kill("SIGKILL");
    }, 5000);
    void child.exited.then(() => {
      clearTimeout(terminate);
      clearTimeout(force);
    });
  }
  function check(diagnostics: string) {
    if (writeFailed) {
      throw Error(`Could not write to Pi. ${diagnostics.trim()}`.trimEnd());
    }
    if (forced) {
      throw new Error("Pi did not shut down in time; forced exit.");
    }
  }
  return {
    send,
    close,
    check,
    get closing() {
      return closing;
    },
  };
}

async function diagnosticsFrom(stream: AsyncIterable<Uint8Array>) {
  let tail = "";
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    tail = (tail + decoder.decode(chunk, { stream: true })).slice(-2000);
  }
  return tail;
}

async function readEvents(
  stream: AsyncIterable<Uint8Array>,
  channel: ReturnType<typeof channelForInput>,
  receive: (event: Event) => void,
) {
  const decoder = new TextDecoder();
  let buffer = "";
  let received = false;
  for await (const chunk of stream) {
    const lines = (buffer + decoder.decode(chunk, { stream: true })).split(
      "\n",
    );
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim() || channel.closing) {
        continue;
      }
      received = true;
      const event = parsePiEvent(line);
      if (event) {
        receive(event);
      }
    }
  }
  return received;
}

export function rpcTransport(
  options: Options,
  receive: (event: Event) => void,
) {
  const child = launch(options);
  const input = channelForInput(child);
  const errors = diagnosticsFrom(child.stderr);
  async function run() {
    try {
      const received = await readEvents(child.stdout, input, receive);
      const code = await child.exited;
      const diagnostics = await errors;
      input.check(diagnostics);
      // Never offer a restart after receiving any RPC event or during shutdown.
      if (!received && !input.closing && code === 1) {
        const conflict = diagnostics
          .split("\n")
          .find((line) =>
            /Failed to load extension .+: Flag "--hand(?:-[a-z0-9-]+)?" conflicts with /.test(
              line,
            ),
          );
        if (conflict) {
          throw new HandFlagConflict(conflict);
        }
      }
      if (code !== 0 || !input.closing) {
        throw new Error(`Pi exited (${code}): ${diagnostics.trim()}`);
      }
    } finally {
      input.close();
      await child.exited;
    }
  }
  return { send: input.send, close: input.close, run };
}

// Windows distribution: Node drives Pi over raw pipes; no shell or cmd shim.
function nativeChild(bin: string, args: Array<string>, options: Options) {
  const child = spawn(bin, args, {
    cwd: options.cwd,
    env: options.env,
    windowsHide: true,
    stdio: "pipe",
  });
  let failure: Error | undefined;
  child.on("error", (error) => {
    failure = error;
  });
  child.stdin.on("error", (error) => {
    failure = error;
  });
  const exited = new Promise<number>((resolve) => {
    child.once("close", (code) => resolve(failure ? 1 : (code ?? 1)));
  });
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    stderr: child.stderr,
    exited,
    kill: (sig: NodeJS.Signals) => child.kill(sig),
  };
}
