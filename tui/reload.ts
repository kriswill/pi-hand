import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import {
  watch,
  type FSWatcher,
  openSync,
  readSync,
  closeSync,
  constants,
  fstatSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { Options } from "./rpc.ts";
import { noModel } from "./login.ts";

// Never use --continue: another process can make a different session the newest.
export function reloadArgs(config: Options, state: RpcSessionState) {
  const args: string[] = [];
  if (config.workspace) args.push("--workspace");
  for (let i = 0; i < config.args.length; i++) {
    const arg = config.args[i]!;
    if (arg === "--continue") continue;
    if (
      arg === "--session" ||
      arg === "--thinking" ||
      (state.model && (arg === "--model" || arg === "--provider"))
    ) {
      i++;
      continue;
    }
    args.push(arg);
  }
  if (state.model && !noModel(state.model))
    args.push("--provider", state.model.provider, "--model", state.model.id);
  args.push("--thinking", state.thinkingLevel);
  // Do not turn a fresh, unsaved launch into an explicit resume: /login
  // requires an empty session with neither --session nor --continue.
  if (
    state.sessionFile &&
    (state.messageCount ||
      state.sessionName ||
      config.args.includes("--session"))
  )
    args.push("--session", resolve(config.cwd, state.sessionFile));
  return args;
}

// A session can be moved or replaced while the terminal is running. Read just
// the header, not the transcript, and don't follow a link or block on a pipe.
export function savedSession(state: RpcSessionState) {
  if (!state.sessionFile) return !state.messageCount;
  let fd: number | undefined;
  try {
    fd = openSync(
      state.sessionFile,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    if (!fstatSync(fd).isFile()) return false;
    const buffer = Buffer.alloc(65536);
    const bytes = readSync(fd, buffer, 0, buffer.length, 0);
    const header = JSON.parse(
      buffer.toString("utf8", 0, bytes).split("\n", 1)[0]!,
    );
    return header.type === "session" && header.id === state.sessionId;
  } catch (error) {
    // Pi creates the file lazily on the first turn.
    return (
      !state.messageCount && (error as NodeJS.ErrnoException).code === "ENOENT"
    );
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Ask Pi for fresh state only after the client looks idle. Check both again
// on the reply: the editor, session or agent may have changed in between.
export function liveReload(
  root: string,
  client: {
    idle: () => boolean;
    current: () => string | undefined;
    probe: () => string | undefined;
    redraw: () => void;
    warn: (text: string) => void;
    restart: (state: RpcSessionState) => void;
  },
) {
  let revision = 0;
  let pending = "";
  let target: string | undefined;
  let probe: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchers: FSWatcher[] = [];
  function poll() {
    if (client.idle()) probe = client.probe();
    if (!probe) timer = setTimeout(poll, 250);
  }
  // Parse and resolve local imports without executing edited code. A partial
  // save must not destroy the running terminal. A newer save supersedes this one.
  async function check(ticket: number) {
    let valid = false;
    try {
      valid = (
        await Bun.build({
          entrypoints: [
            join(root, "tui/main.ts"),
            join(root, "scripts/dev-profile.ts"),
          ],
          root,
          target: "bun",
          packages: "external",
          throw: false,
        })
      ).success;
    } catch {
      /* The entry itself may be temporarily missing during a save. */
    }
    if (ticket !== revision) return;
    if (valid) poll();
    else {
      pending = "";
      client.warn(
        "Reload failed: source did not build. Fix the edit and save again.",
      );
      client.redraw();
    }
  }
  function request(reason: string) {
    if (!pending) target = client.current();
    pending = reason;
    clearTimeout(timer);
    probe = undefined;
    const ticket = ++revision;
    timer = setTimeout(() => void check(ticket), 350);
    client.redraw();
  }
  for (const dir of ["src", "tui"]) {
    const failed = () => client.warn(`Cannot watch ${dir}/. Use /reload.`);
    try {
      const watcher = watch(join(root, dir), { recursive: true }, (_, file) => {
        if (file?.endsWith(".ts")) request("Source changed");
      });
      watcher.on("error", failed);
      watchers.push(watcher);
    } catch {
      failed();
    }
  }
  return {
    get pending() {
      return pending;
    },
    request,
    response(id: string | undefined, state?: RpcSessionState) {
      if (!probe || id !== probe) return false;
      probe = undefined;
      if (
        !state ||
        state.sessionId !== client.current() ||
        (target && target !== state.sessionId)
      ) {
        client.warn("Reload cancelled: session changed or unavailable.");
      } else if (
        !client.idle() ||
        state.isCompacting ||
        state.isStreaming ||
        state.pendingMessageCount
      ) {
        timer = setTimeout(poll, 250);
        return true;
      } else if (!savedSession(state)) {
        client.warn("Reload cancelled: saved session missing or changed.");
      } else client.restart(state);
      pending = "";
      client.redraw();
      return true;
    },
    close() {
      revision++;
      clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
    },
  };
}
