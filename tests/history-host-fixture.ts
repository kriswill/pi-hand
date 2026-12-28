// Pi's side of History, with the authority that a test takes away.
import type { SessionManager } from "@earendil-works/pi-coding-agent";
import { setupContext } from "../src/context/commands.ts";
import { objectJSON } from "../src/values.ts";
import { api, context } from "./pi-fixture.ts";
import { hooks } from "./pi-hooks.ts";
import { required } from "./required.ts";

function select(
  pages: Array<ReturnType<typeof objectJSON>>,
  change: () => void,
  mode: string,
  at: string,
  // Pressed on the Bash row of the list that History returned to.
  key?: string,
): ReturnType<typeof context>["ui"]["select"] {
  let bash = -1;
  return async (_title, options) => {
    const meta = objectJSON(required(options[0]));
    pages.push(meta);
    if ((meta.page ?? "list") === at) {
      change();
    }
    if (!meta.page) {
      const rows = options.slice(1).map((_, i) => i);
      // An edit opens the list again.
      if (bash >= 0) {
        return undefined;
      }
      bash = rows.findIndex((i) =>
        String(objectJSON(required(options[i + 1])).actions).includes("d"),
      );
      return mode === "cancel"
        ? undefined
        : `history:${mode === "stale" ? "old" : meta.token}:${mode === "all" ? JSON.stringify(rows) : mode}`;
    }
    if (meta.page === "history") {
      return `preview:${meta.token}:2`;
    }
    if (meta.page === "working" || meta.page === "chart") {
      return `back:${meta.token}`;
    }
    return key && `${key}:${bash}`;
  };
}
function initial() {
  return {
    enabled: true,
    installed: true,
    tools: true,
    restricted: false,
    trusted: true,
    pending: false,
    idle: true,
    attached: true,
  };
}
function command(
  state: ReturnType<typeof initial>,
  writes: Array<unknown>,
  on: ReturnType<typeof hooks>["on"],
) {
  const pi = api({
    on,
    getFlag: (key) =>
      key === "hand-client"
        ? state.attached
        : key === "hand-read-only" && state.restricted,
    appendEntry: (_, data) => writes.push(data),
    getActiveTools: () => (state.tools ? ["bash"] : []),
  });
  return setupContext(
    pi,
    () => state.enabled,
    undefined,
    undefined,
    undefined,
    () => state.installed,
  );
}
export function host(sm: SessionManager) {
  const events = hooks(),
    abort = new AbortController();
  const state = initial();
  const writes: Array<unknown> = [];
  const review = command(state, writes, events.on);
  const notices: Array<string> = [];
  const ctx = {
    ...context({
      mode: "rpc",
      hasUI: true,
      isIdle: () => state.idle,
      hasPendingMessages: () => state.pending,
      isProjectTrusted: () => state.trusted,
      signal: abort.signal,
      ui: { notify: (t) => notices.push(t) },
    }),
    cwd: sm.getCwd(),
    sessionManager: sm,
  };
  const pages: Array<ReturnType<typeof objectJSON>> = [];
  let scans = 0;
  const project = sm.buildSessionProjection.bind(sm);
  sm.buildSessionProjection = (...args) => {
    scans++;
    return project(...args);
  };
  async function run(
    change = () => {},
    mode = "all",
    at = "history",
    key?: string,
  ) {
    ctx.ui.select = select(pages, change, mode, at, key);
    await review("review", ctx);
    return pages.map((p) => p.page ?? "list");
  }
  return {
    // Every sentence the user gets: over the list, or after it has closed.
    said: () => [
      ...pages.flatMap((p) => (p.reason ? [String(p.reason)] : [])),
      ...notices,
    ],
    ctx,
    state,
    run,
    pages,
    abort,
    writes,
    revision: () => events.fire("session_tree", {}, ctx),
    scans: () => scans,
  };
}
