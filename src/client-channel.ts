import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// Attachment identifies a transport, not permission to perform any operation.
export function clientAttached(pi: ExtensionAPI, ctx: ExtensionContext) {
  return ctx.mode === "rpc" && pi.getFlag("hand-client") === true;
}
// The one question that stays open. Only the client's queue answers it. Its
// placeholder is this mark again, the state and the session ID.
export const waitingTitle = "pi-hand:waiting";
export interface Edit {
  actor: "model" | "operator";
  before: number;
  after: number;
  window: number;
}
export type Workspace = { id: string; cwd: string };
const keys = {
  account: "pi-hand:account",
  auth: "pi-hand:auth",
  mcp: "pi-hand:mcp",
  reload: "pi-hand:dev-reload",
  workspace: "pi-hand:workspace",
  edit: "pi-hand:edit-v1",
  unsent: "pi-hand:unsent",
  announced: "pi-hand:announced",
  over: "pi-hand:over",
} as const;
type Signal =
  | {
      kind:
        "auth" | "account" | "mcp" | "reload" | "unsent" | "announced" | "over";
      value: string | undefined;
    }
  | { kind: "workspace"; value: Workspace | undefined }
  | { kind: "edit"; value: Edit };
export function publish(
  ui: Pick<ExtensionContext["ui"], "setStatus">,
  signal: Signal,
) {
  const { kind, value } = signal;
  ui.setStatus(
    keys[kind],
    typeof value === "object" ? JSON.stringify(value) : value,
  );
}
function object(text?: string) {
  if (!text) {
    return;
  }
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === "object") {
      return value;
    }
  } catch {
    /* malformed signals carry no authority */
  }
  return undefined;
}
function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
export function decodeEdit(payload?: string): Edit | undefined {
  if (!payload || payload.length > 256) {
    return;
  }
  return editFields(object(payload));
}
function editFields(data?: object): Edit | undefined {
  if (
    !data ||
    !(
      "actor" in data &&
      "before" in data &&
      "after" in data &&
      "window" in data
    )
  ) {
    return;
  }
  const { actor, before, after, window } = data;
  if (
    (actor === "model" || actor === "operator") &&
    count(before) &&
    count(after) &&
    count(window) &&
    window > 0
  ) {
    return { actor, before, after, window };
  }
  return undefined;
}
function workspace(payload?: string): Workspace | undefined {
  const data = object(payload);
  if (
    data &&
    "id" in data &&
    "cwd" in data &&
    typeof data.id === "string" &&
    typeof data.cwd === "string"
  ) {
    const value = { id: data.id, cwd: data.cwd };
    if (JSON.stringify(value) === payload) {
      return value;
    }
  }
  return undefined;
}
export function readStatus(key: string, text?: string) {
  switch (key) {
    case keys.auth:
      return { kind: "auth", value: text } as const;
    case keys.account:
      return { kind: "account", value: text } as const;
    case keys.mcp:
      return { kind: "mcp", value: text } as const;
    case keys.reload:
      return { kind: "reload", value: text } as const;
    case keys.unsent:
      return { kind: "unsent", value: text } as const;
    case keys.announced:
      return { kind: "announced", value: text } as const;
    case keys.over:
      return { kind: "over", value: text } as const;
    case keys.edit:
      return { kind: "edit", value: decodeEdit(text) } as const;
    case keys.workspace:
      return { kind: "workspace", value: workspace(text) } as const;
    default:
      return undefined;
  }
}
