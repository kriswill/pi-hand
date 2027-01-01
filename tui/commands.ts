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
import { cutMiddle } from "./at-list.ts";
import type { FileList } from "./at-list.ts";
import { filter } from "./filter.ts";
import { keys } from "./shortcuts.ts";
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
  [
    "Conversation",
    "detach",
    "remove the attached images, or one by its number",
  ],
  [
    "Conversation",
    "recover",
    "recover a draft · parked imports from another session",
  ],
  [
    "Conversation",
    "compact",
    "have the model summarize earlier messages: /compact [GUIDANCE]",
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
  "/compact",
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
  // Takes a row while the rows are files for an `@`.
  take?: (item: Item) => void;
  // The user closed the list, until it is asked for again.
  closed = false;
  files?: FileList;
  // An Enter or Tab that waits for the files. A key or a new text drops it.
  waiting?: string;
  play?: (key: string) => void;
  private visible: Array<Item> = [];
  constructor(private height: () => number) {}
  offer(items: Array<Item>, take: (item: Item) => void) {
    if (this.shortcuts || this.choices || !(items.length || this.take)) {
      return;
    }
    // For the same text, stay on the row that the user moved to, or that a
    // waiting key is for. If it is gone, so is the key.
    const stay = this.moved || this.waiting;
    const kept = stay ? this.shown[this.index]?.name : undefined;
    const index = items.findIndex(({ name }) => name === kept);
    this.waiting = kept && index < 0 ? undefined : this.waiting;
    this.dismiss();
    this.shown = items;
    this.take = items.length ? take : undefined;
    this.moved = index >= 0;
    this.index = Math.max(0, index);
    this.closed = false;
  }
  click(y: number) {
    const item = this.take && this.visible[y];
    return !!item && !this.files?.reading && this.pick(item);
  }
  private pick(item: Item) {
    const { take } = this;
    this.dismiss();
    take?.(item);
    return !!take;
  }
  get active() {
    return this.shortcuts || !!this.shown.length || !!this.choices;
  }
  dismiss() {
    this.closed = true;
    this.take = undefined;
    this.shortcuts = false;
    this.choices = undefined;
    this.shown = [];
    this.index = 0;
    this.moved = false;
  }
  change(text: string) {
    this.waiting = undefined;
    const { items = [], start } = this.choices ?? {};
    this.index = start && !text ? Math.max(0, items.indexOf(start)) : 0;
    this.moved = this.shortcuts = false;
    this.take = undefined;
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
    return !(this.choices || this.shortcuts || this.take || !this.shown.length);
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
    this.visible = this.shown.slice(start, start + count);
    const prefix = this.choices ? "" : "/";
    const labels = this.visible.map(({ name, description }) =>
      this.take
        ? cutMiddle(name, width - (description ? 11 : 5))
        : prefix + name,
    );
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
    const held = !!this.files?.holds(data);
    if (held || !this.active) {
      return held;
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
    if (this.take) {
      this.pick(choice);
    } else if (this.choices) {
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
