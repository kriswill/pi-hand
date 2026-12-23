import { field } from "../src/values.ts";
import {
  decodePrintableKey,
  isKeyRelease,
  matchesKey,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import type { RpcSessionState } from "@earendil-works/pi-coding-agent";
import { checkoutLauncher } from "./platform.ts";
import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import { sessionHeader } from "./resume.ts";
import { join } from "node:path";

export function savedSession(state: RpcSessionState) {
  if (!state.sessionFile) {
    return !state.messageCount;
  }
  try {
    return sessionHeader(state.sessionFile)?.id === state.sessionId;
  } catch (error) {
    // Pi creates the file lazily on the first turn.
    return !state.messageCount && field(error, "code") === "ENOENT";
  }
}

// Ask Pi for fresh state only after the client looks idle. Check both again
// on the reply: the editor, session or agent may have changed in between.
export function liveReload(root: string, client: ReloadClient) {
  let revision = 0;
  let pending = "";
  let target: string | undefined;
  let probe: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function poll() {
    if (client.idle()) {
      probe = client.probe();
    }
    if (!probe) {
      timer = setTimeout(poll, 250);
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
    timer = scheduleCheck(
      root,
      () => ticket === revision,
      poll,
      () => {
        pending = "";
        client.warn(buildWarning);
        client.redraw();
      },
    );
    client.redraw();
  }
  const stopWatching = watchSources(root, client, request);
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
      if (!finishProbe(state, target, client)) {
        timer = setTimeout(poll, 250);
        return true;
      }
      pending = "";
      client.redraw();
      return true;
    },
    close() {
      revision++;
      clearTimeout(timer);
      stopWatching();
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

  capture(data: string, windows = process.platform === "win32") {
    if (isKeyRelease(data)) {
      return;
    }
    if (matchesKey(data, "enter") || matchesKey(data, "alt+enter")) {
      this.submitted = !!this.text;
      return;
    }
    if (!windows && matchesKey(data, "ctrl+c")) {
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
    this.insert(data, windows);
  }
  private insert(data: string, windows: boolean) {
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
          this.capture(key, windows);
        }
      }
      return;
    }
    this.append(inputText(data, paste));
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

type ReloadClient = {
  idle: () => boolean;
  current: () => string | undefined;
  probe: () => string | undefined;
  redraw: () => void;
  warn: (text: string) => void;
  restart: (state: RpcSessionState) => void;
};
function watchSources(
  root: string,
  client: ReloadClient,
  request: (reason: string) => void,
) {
  const watchers: Array<FSWatcher> = [];
  for (const dir of ["src", "tui", "dev"]) {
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
  return () => {
    for (const watcher of watchers) {
      watcher.close();
    }
  };
}
async function builds(root: string) {
  let valid = false;
  try {
    valid = (
      await Bun.build({
        entrypoints: [
          ...(checkoutLauncher ? [checkoutLauncher] : []),
          join(root, "tui/main.ts"),
          join(root, "scripts/dev-profile.ts"),
          join(root, "dev/viewer.ts"),
          join(root, "dev/guest.ts"),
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
  return valid;
}
function inputText(data: string, paste: boolean) {
  return matchesKey(data, "tab")
    ? "\t"
    : matchesKey(data, "shift+enter")
      ? "\n"
      : paste
        ? stripTerminalSequences(
            data.slice(6, -6).replaceAll(/\r\n?/g, "\n"),
          ).replaceAll(/(?!\n|\t)\p{Cc}/gu, "")
        : (decodePrintableKey(data) ?? (/\p{Cc}/u.test(data) ? "" : data));
}

function finishProbe(
  state: RpcSessionState | undefined,
  target: string | undefined,
  client: ReloadClient,
) {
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
    return false;
  } else if (!savedSession(state)) {
    client.warn("Reload cancelled: saved session missing or changed.");
  } else {
    client.restart(state);
  }
  return true;
}
const buildWarning =
  "Reload failed: source did not build. The old frontend is still running. Fix the edit and save again.";
// Never reload a partial save or a build superseded by a newer edit.
function scheduleCheck(
  root: string,
  current: () => boolean,
  poll: () => void,
  fail: () => void,
) {
  return setTimeout(
    () =>
      void builds(root).then((valid) => {
        if (current()) {
          if (valid) {
            poll();
          } else {
            fail();
          }
        }
      }),
    350,
  );
}
