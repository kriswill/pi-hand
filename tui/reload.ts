import {
  decodePrintableKey,
  isKeyRelease,
  matchesKey,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { sessionHeader } from "./resume.ts";
import { join, resolve } from "node:path";
import type { Options } from "./rpc.ts";
import { noModel } from "./login.ts";

// Never use --continue: another process can make a different session the newest.
export function reloadArgs(config: Options, state: RpcSessionState) {
  const args: Array<string> = [];
  if (config.workspace) {
    args.push("--workspace");
  }
  if (config.telemetry === false) {
    args.push("--no-hand-telemetry");
  }
  for (let i = 0; i < config.args.length; i++) {
    const arg = config.args[i]!;
    if (arg === "--continue") {
      continue;
    }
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
  if (state.model && !noModel(state.model)) {
    args.push("--provider", state.model.provider, "--model", state.model.id);
  }
  args.push("--thinking", state.thinkingLevel);
  // Do not turn a fresh, unsaved launch into an explicit resume: /login
  // requires an empty session with neither --session nor --continue.
  if (
    state.sessionFile &&
    (state.messageCount ||
      state.sessionName ||
      config.args.includes("--session"))
  ) {
    args.push("--session", resolve(config.cwd, state.sessionFile));
  }
  return args;
}

export function savedSession(state: RpcSessionState) {
  if (!state.sessionFile) {
    return !state.messageCount;
  }
  try {
    return sessionHeader(state.sessionFile)?.id === state.sessionId;
  } catch (error) {
    // Pi creates the file lazily on the first turn.
    return (
      !state.messageCount && (error as NodeJS.ErrnoException).code === "ENOENT"
    );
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
  const watchers: Array<FSWatcher> = [];
  function poll() {
    if (client.idle()) {
      probe = client.probe();
    }
    if (!probe) {
      timer = setTimeout(poll, 250);
    }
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
    if (ticket !== revision) {
      return;
    }
    if (valid) {
      poll();
    } else {
      pending = "";
      client.warn(
        "Reload failed: source did not build. The old frontend is still running. Fix the edit and save again.",
      );
      client.redraw();
    }
  }
  function request(reason: string) {
    if (!pending) {
      target = client.current();
    }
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
        if (file?.endsWith(".ts")) {
          request("Source changed");
        }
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
      if (!probe || id !== probe) {
        return false;
      }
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
      } else {
        client.restart(state);
      }
      pending = "";
      client.redraw();
      return true;
    },
    close() {
      revision++;
      clearTimeout(timer);
      for (const watcher of watchers) {
        watcher.close();
      }
    },
  };
}

// Only collect text, never replay terminal events, commands or submit keys.
// A second paste after Enter remains distinguishable in the recovered draft.
const graphemes = new Intl.Segmenter();

export class ReloadDraft {
  text = "";
  cancelledHandoff = false;
  private submitted = false;

  capture(data: string) {
    if (isKeyRelease(data)) {
      return;
    }
    if (matchesKey(data, "enter") || matchesKey(data, "alt+enter")) {
      this.submitted = !!this.text;
      return;
    }
    if (matchesKey(data, "ctrl+c")) {
      this.text = "";
      this.submitted = false;
      return;
    }
    if (matchesKey(data, "ctrl+u")) {
      if (!this.submitted) {
        this.text = this.text.slice(0, this.text.lastIndexOf("\n") + 1);
      }
      return;
    }
    if (matchesKey(data, "backspace")) {
      if (this.submitted) {
        this.submitted = false;
      } else {
        const last = graphemes
          .segment(this.text)
          .containing(this.text.length - 1);
        if (last) {
          this.text = this.text.slice(0, last.index);
        }
      }
      return;
    }
    const paste =
      data.startsWith("\u001b[200~") && data.endsWith("\u001b[201~");
    if (
      !paste &&
      !data.includes("\u001b") &&
      data.length > 1 &&
      /\p{Cc}/u.test(data)
    ) {
      for (const key of data.replaceAll(/\r\n?/g, "\n")) {
        if (key === "\n") {
          this.append(key);
        } else {
          this.capture(key);
        }
      }
      return;
    }
    const value = matchesKey(data, "tab")
      ? "\t"
      : matchesKey(data, "shift+enter")
        ? "\n"
        : paste
          ? stripTerminalSequences(
              data.slice(6, -6).replaceAll(/\r\n?/g, "\n"),
            ).replaceAll(/(?!\n|\t)\p{Cc}/gu, "")
          : (decodePrintableKey(data) ?? (/\p{Cc}/u.test(data) ? "" : data));
    this.append(value);
  }

  private append(value: string) {
    if (!value) {
      return;
    }
    if (this.submitted && this.text) {
      this.text += "\n";
    }
    this.submitted = false;
    this.text += value;
  }
}
