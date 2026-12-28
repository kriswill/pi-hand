import { present } from "../src/values.ts";
import { selectorHelp } from "./shell-selector.ts";
import { shellAction } from "./shell.ts";
import { followUpKey } from "./platform.ts";
import type { RpcResponse } from "@earendil-works/pi-coding-agent";
import {
  matchesKey,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { filter } from "./filter.ts";
import { clean, lines, paint } from "./view.ts";

type Remote = Extract<
  RpcResponse,
  { command: "get_commands"; success: true }
>["data"]["commands"][number];
export type Item = {
  name: string;
  description: string;
  group: string;
  search?: { aliases: string; models: string };
  source?: Remote["source"];
  // Its own row, beside all that are shown, and more lines while selected. The
  // list then keeps its order while the user filters.
  row?: (
    width: number,
    shown: ReadonlyArray<Item>,
  ) => readonly [label: string, description: string];
  detail?: (width: number) => Array<string>;
};
const local = [
  [
    "Conversation",
    "fork",
    "copy this conversation, whole or up to a prompt, into a new session",
  ],
  ["Conversation", "clone", "copy the whole conversation into a new session"],
  [
    "Conversation",
    "context",
    "browse messages, summarize Bash results or restore edits",
  ],
  ["Conversation", "image", "add a local image: /image PATH"],
  [
    "Conversation",
    "copy",
    "copy a reply, block, image or expanded tool detail",
  ],
  ["Conversation", "preview", "view local images only: /preview [PATH]"],
  ["Conversation", "detach", "remove all or one: /detach [N]"],
  [
    "Conversation",
    "recover",
    "recover a draft · parked imports from another session",
  ],
  ["Session", "new", "start a new session in this directory"],
  ["Session", "resume", "browse saved sessions and forks for this project"],
  ["Session", "rename", "give this session a title: /rename TITLE"],
  ["Session", "status", "model, context, credentials and session cost"],
  [
    "Session",
    "quit",
    process.platform === "win32"
      ? "leave pi-hand (also /exit)"
      : "leave pi-hand (also /exit or Ctrl+D)",
  ],
  ["Model", "login", "connect a provider in a fresh session"],
  ["Model", "model", "choose an available Pi model"],
  ["Model", "effort", "choose a supported reasoning effort"],
  ["Model", "usage", "show session token usage and cost"],
  ["Workspace", "checkpoint", "remember one file: /checkpoint relative/path"],
  ["Workspace", "diff", "compare checkpoint with current file"],
  ["Workspace", "undo", "restore with the code from /diff"],
  ["Workspace", "discard", "forget in-memory checkpoint"],
  ["Setup", "theme", "choose system, light or dark and a highlight color"],
  ["Setup", "update", "check pi-hand for a newer npm release"],
  ["Setup", "skills", "list skill commands available to this session"],
  ["Setup", "help", "commands and keys"],
] as const;

const reserved = new Set<string>([
  ...local.map(([, name]) => name),
  "exit",
  "sync",
]);
const acceptsArgs = new Set([
  "/theme",
  "/recover",
  "/image",
  "/preview",
  "/detach",
  "/rename",
  "/checkpoint",
  "/undo",
]);
const unsupported = "Unsupported command. Use /help for available controls.";

// Early actions bypass prompt history and the normal session readiness gate.
export function resolveCommand(
  input: string,
  items: Array<Item>,
  devReload: boolean,
) {
  const cmd = present(input.split(/\s/, 1)[0]);
  const arg = input.slice(cmd.length).trim();
  if (cmd === "/login") {
    return { kind: "login" } as const;
  }
  if (input === "/quit" || input === "/exit") {
    return { kind: "exit" } as const;
  }
  if (input === "/sync") {
    return { kind: "sync" } as const;
  }
  if (cmd === "/reload" && devReload) {
    return { kind: "reload", arg } as const;
  }
  if (input.startsWith("!")) {
    return shellAction(input);
  }
  if (!cmd.startsWith("/")) {
    return { kind: "text" } as const;
  }
  return resolveSlash(cmd, arg, input, items);
}
function resolveSlash(
  cmd: string,
  arg: string,
  input: string,
  items: Array<Item>,
) {
  const name = cmd.slice(1);
  const item = items.find((i) => i.name === name);
  if (reserved.has(name)) {
    if (arg && !acceptsArgs.has(cmd)) {
      return {
        kind: "error",
        message: `Use ${cmd} without arguments.`,
      } as const;
    }
    if (cmd !== "/context") {
      return { kind: "local", cmd, arg } as const;
    }
    if (item && !item.source) {
      return { kind: "context" } as const;
    }
  } else if (item?.source) {
    return {
      kind: "remote",
      source: item.source,
      message: input.replace(/^(\S+)\s+/, "$1 "),
    } as const;
  }
  return { kind: "error", message: unsupported } as const;
}

export function catalog(
  remote: Array<Pick<Remote, "name" | "source" | "description">>,
  workspace = false,
  devReload = false,
) {
  const names = new Set(
    remote.flatMap((c) => (c.source === "extension" ? [c.name] : [])),
  );
  const items = localItems(names, workspace);
  if (devReload) {
    items.push({
      group: "Setup",
      name: "reload",
      description: "reload live TypeScript when idle and resume this session",
    });
  }
  for (const c of remote) {
    if (
      !/^[^\s\p{Cc}\p{Cf}]+$/u.test(c.name) ||
      reserved.has(c.name) ||
      items.some((i) => i.name === c.name)
    ) {
      continue;
    }
    items.push({
      group: "Pi",
      name: c.name,
      source: c.source,
      description: `${c.source} · ${clean(c.description ?? "").replaceAll(/\s+/g, " ")}`,
    });
  }
  return items;
}

const shortcuts = [
  ["/", "commands"],
  ["!cmd", "Bash → context"],
  ["!!cmd", "Bash (no context)"],
  ["!shell:", "e.g. !!pwsh: pwd"],
  ["@", "mention a file"],
  ["enter", "send or steer"],
  ["alt+enter", "queue follow-up"],
  ["↑ ↓", "history or select"],
  ["tab", "complete"],
  ["esc", "dismiss or stop"],
  ["f7", "context (keeps draft)"],
  ["ctrl+o", "tool details"],
  ["ctrl+v", "paste image"],
  ["pgup pgdn", "scroll"],
  process.platform === "win32"
    ? ["/quit", "exit (or /exit)"]
    : ["ctrl+d", "quit when empty"],
  ["?", "shortcuts"],
] as const;
function keys(width: number, followUp: string) {
  const cols = Math.min(3, Math.max(1, Math.floor(width / 31)));
  const n = Math.ceil(shortcuts.length / cols),
    size = Math.floor(width / cols);
  return Array.from({ length: n }, (_, i) =>
    Array.from({ length: cols }, (_, j) => {
      const entry = shortcuts[i + n * j];
      if (!entry) {
        return "";
      }
      const label =
        entry[0] === "alt+enter" ? followUp.toLowerCase() : entry[0];
      const row = truncateToWidth(
        "  " + paint("accent", label.padEnd(11)) + paint("muted", entry[1]),
        size,
      );
      return row + " ".repeat(Math.max(0, size - visibleWidth(row)));
    }).join(""),
  );
}
export function helpPanel(items: Array<Item>, followUp = followUpKey()) {
  return lines((width) => {
    const out = [""];
    let group = "";
    const indent = width < 36 ? 4 : 16;
    for (const item of items) {
      if (group !== item.group) {
        group = item.group;
        out.push(paint("accent", "  " + group));
      }
      const label = "    /" + item.name;
      const stacked = visibleWidth(label) >= indent;
      if (stacked) {
        out.push(truncateToWidth(label, width));
      }
      wrapTextWithAnsi(item.description, width - indent).forEach((line, i) =>
        out.push(
          (!stacked && !i ? label : "").padEnd(indent) + paint("muted", line),
        ),
      );
    }
    return [
      ...out,
      ...wrapTextWithAnsi(selectorHelp, width - 4).map((line) =>
        paint("muted", `  ${line}`),
      ),
      paint("accent", "  Keys"),
      ...keys(width, followUp),
      "",
    ].map((row) => truncateToWidth(row, width));
  });
}

export class CommandMenu {
  items: Array<Item> = [];
  followUpKey = followUpKey();
  private shown: Array<Item> = [];
  private index = 0;
  private moved = false;
  private shortcuts = false;
  private choices?: {
    title: string;
    items: Array<Item>;
    choose: (name: string, item: Item) => void;
    start?: Item;
  };
  constructor(private height: () => number) {}
  get active() {
    return this.shortcuts || !!this.shown.length || !!this.choices;
  }
  dismiss() {
    this.shortcuts = false;
    this.choices = undefined;
    this.shown = [];
    this.index = 0;
    this.moved = false;
  }
  change(text: string) {
    const { items = [], start } = this.choices ?? {};
    this.index = start && !text ? Math.max(0, items.indexOf(start)) : 0;
    this.moved = this.shortcuts = false;
    this.shown = this.choices
      ? filter(this.choices.items, text)
      : /^\/[^/\s]*$/.test(text)
        ? filter(this.items, text.slice(1))
        : [];
  }
  choose(
    title: string,
    items: Array<Item> = [],
    choose: (name: string, item: Item) => void = () => {},
    start?: Item,
  ) {
    this.choices = {
      title,
      items: items.toSorted(
        (a, b) =>
          Number(b.description === "current") -
          Number(a.description === "current"),
      ),
      choose,
      start,
    };
    this.change("");
    const current = this.choices;
    return () => this.choices === current;
  }
  get choosing() {
    return !!this.choices;
  }
  // Suggestions for typed slash text. Pickers and the shortcut panel own input.
  get suggesting() {
    return !this.choices && !this.shortcuts && !!this.shown.length;
  }
  // The operator moved to a suggestion other than the text they typed.
  selectedOther(text: string) {
    return this.moved && "/" + this.shown[this.index]?.name !== text;
  }
  render(width: number) {
    const limit = Math.max(1, this.height() - 7);
    if (this.shortcuts) {
      return keys(width, this.followUpKey).slice(0, limit);
    }
    if (!this.active) {
      return [];
    }
    const rows: Array<string> = [];
    if (this.choices) {
      rows.push(" " + this.choices.title);
    }
    const detail = this.shown[this.index]?.detail?.(width - 1) ?? [];
    const count = Math.min(
      8,
      Math.max(1, limit - rows.length - 1 - detail.length),
    );
    const start = Math.max(
      0,
      Math.min(this.index - Math.floor(count / 2), this.shown.length - count),
    );
    const prefix = this.choices ? "" : "/";
    const labels = this.shown
      .slice(start, start + count)
      .map((item) => prefix + item.name);
    const pad = Math.min(
      Math.floor(width / 2),
      Math.max(0, ...labels.map(visibleWidth)) + 3,
    );
    labels.forEach((name, i) => {
      const selected = start + i === this.index;
      const item = present(this.shown[start + i]);
      const gap = " ".repeat(Math.max(2, pad - visibleWidth(name)));
      const [label, desc] = item.row?.(width - 3, this.shown) ?? [
        name + gap,
        item.description,
      ];
      rows.push(
        selected
          ? paint("accent", ` ❯ ${label}${desc}`)
          : `   ${label}${paint("muted", desc)}`,
      );
    });
    rows.push(
      ...detail.map((line) => paint("muted", ` ${line}`)),
      ...this.hint(count),
    );
    return rows.slice(0, limit).map((row) => truncateToWidth(row, width));
  }
  private hint(count: number) {
    const { index, shown, choices } = this;
    if (!shown.length) {
      // While a list loads, or without one, the title says so.
      const none = choices?.items.length === 0;
      return [none ? " Esc to cancel" : " No matches · Esc to cancel"];
    }
    if (shown.length > count) {
      return [
        paint("muted", `   ${index + 1} of ${shown.length} · ↑↓ for more`),
      ];
    }
    const enter = choices?.start ? "open" : "select";
    return choices
      ? [paint("muted", ` ↑↓ move · enter ${enter} · esc cancel`)]
      : [];
  }
  handle(
    data: string,
    text: string,
    set: (s: string) => void,
    submit: (s: string) => void,
  ) {
    if (data === "?" && !text && !this.choices) {
      this.shortcuts = !this.shortcuts;
      return true;
    }
    if (!this.active) {
      return false;
    }
    if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
      const clear = this.choosing || matchesKey(data, "ctrl+c");
      this.dismiss();
      if (clear) {
        set("");
      }
      return true;
    }
    if (this.shortcuts) {
      return false;
    }
    return this.navigate(data, text, set, submit);
  }
  private navigate(
    data: string,
    text: string,
    set: (s: string) => void,
    submit: (s: string) => void,
  ) {
    if (matchesKey(data, "up") || matchesKey(data, "down")) {
      const n = this.shown.length;
      if (n) {
        this.index = (this.index + (matchesKey(data, "up") ? -1 : 1) + n) % n;
      }
      this.moved = true;
      return true;
    }
    if (!matchesKey(data, "enter") && !matchesKey(data, "tab")) {
      return false;
    }
    return this.selectItem(data, text, set, submit);
  }
  private selectItem(
    data: string,
    text: string,
    set: (s: string) => void,
    submit: (s: string) => void,
  ) {
    const choice = this.shown[this.index];
    if (!choice) {
      return true;
    }
    const name = choice.name;
    if (this.choices) {
      if (matchesKey(data, "tab")) {
        set(name);
        return true;
      }
      const { choose } = this.choices;
      this.dismiss();
      set("");
      choose(name, choice);
    } else if (
      matchesKey(data, "tab") ||
      (!this.moved &&
        text !== "/" + name &&
        name !== "status" &&
        name !== "help")
    ) {
      set("/" + name + " ");
      this.dismiss();
    } else {
      this.dismiss();
      set("");
      submit("/" + name);
    }
    return true;
  }
}

function localItems(names: Set<string>, workspace: boolean) {
  const items: Array<Item> = [];
  for (const [group, name, description] of local) {
    if (
      (group !== "Workspace" || workspace) &&
      (name !== "context" || names.has("hand"))
    ) {
      items.push({ group, name, description });
    }
  }
  return items;
}
