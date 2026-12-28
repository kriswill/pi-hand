// `@` in the prompt: the list of files, and the path of the one that is taken.
import { homedir } from "node:os";
import {
  matchesKey,
  sliceByColumn,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {
  listFiles,
  place,
  rank,
  readFolder,
  sorted,
  within,
} from "./at-files.ts";
import type { Client } from "./client.ts";

// `before` is the draft up to the `@`, `typed` what follows up to the cursor.
type Token = { before: string; quote: string; typed: string };
const atWord =
  /(?<=^|[\s"'`<，。、；：！？\p{Ps}\p{Pi}])@(?:(")([^"\n]*)|([^\s"]*))$/u;
export function atToken(text: string): Token | undefined {
  const found = atWord.exec(text);
  const [, quote = "", inside = "", plain = ""] = found ?? [];
  return found
    ? { before: text.slice(0, found.index), quote, typed: inside || plain }
    : undefined;
}

// The user opened a quote right before the `@`, and closes it.
const inQuotes = /["']$/;
// After "!", only names that no shell reads as more than text, quoted or not.
const harmless = /^[\p{L}\p{M}\p{N} ._\-/~+,=@:[\]]+$/u;
// Pi's rules (buildCompletionValue): a path must not read as "!" or "/command".
// Here any absolute path that starts the prompt would.
export function pathText(
  path: string,
  { before, quote }: Token,
  shell?: "cmd" | "other",
  home = homedir(),
) {
  const open = inQuotes.test(before);
  const special = shell
    ? /[ ,=@:[\]]/
    : before.trim()
      ? /\s|(?![!-~])\p{P}|^\/[^/]+$/u
      : /\s|(?![!-~])\p{P}|^\//u;
  let text = path.replace(shell ? /^(?=-|~[^/])/ : /^(?=!)/, "./");
  const full = text.replace(/^~(?=\/)/, () => home.replaceAll("\\", "/"));
  text = shell === "cmd" ? full.replaceAll("/", "\\") : text;
  const quoted = quote || special.test(text);
  // Only without quotes do shells read "~", and cmd never does.
  text = shell === "other" && (quoted || open) ? full : text;
  return quoted && !open ? `"${text}"` : text;
}

export function cutMiddle(path: string, width: number) {
  const size = visibleWidth(path);
  const name = path.slice(path.lastIndexOf("/", path.length - 2));
  const most = Math.min(Math.floor(width / 2), width - 1 - visibleWidth(name));
  const head = Math.max(0, most);
  const from = size - width + 1 + head;
  return size <= width
    ? path
    : `${sliceByColumn(path, 0, head, true)}…${sliceByColumn(path, from, size - from, true)}`;
}

type Folder = { dir: string; paths?: Array<string> };
export class FileList {
  // Which `@` the list is for. A new one lists the files again.
  private id?: string;
  private files: Awaited<ReturnType<typeof listFiles>> = { paths: [] };
  private folder?: Folder;
  // The folder taken last. Its `@` is gone, but the user can go on in it.
  private opened?: Omit<Token, "typed"> & { texts: number };
  private loading = false;
  private until = 0;
  constructor(
    private readonly client: Client,
    private readonly list = listFiles,
    private readonly windows = process.platform === "win32",
  ) {
    client.editor.onInput = (typed) => this.look(typed);
  }
  get reading() {
    return this.loading || (!!this.folder && !this.folder.paths);
  }
  // While a list is on its way, Enter must not send what it would complete, nor
  // take a row of the earlier list.
  holds(key: string) {
    const { menu } = this.client;
    menu.closed ||= matchesKey(key, "escape");
    const rows = menu.take ?? (!menu.active && Date.now() <= this.until);
    const held =
      !!(rows && this.reading && this.id && !menu.closed) &&
      this.token()?.id === this.id &&
      (matchesKey(key, "enter") || matchesKey(key, "tab"));
    menu.waiting = held ? key : menu.waiting;
    return held;
  }
  // After every key and click. Only typing opens the list.
  private look(typed: boolean) {
    const { menu } = this.client;
    if (menu.choosing || (!typed && !menu.take)) {
      return;
    }
    const token = this.token();
    this.opened = token && this.opened;
    if (this.id !== token?.id || menu.closed) {
      this.id = token?.id;
      this.folder = undefined;
      menu.closed = false;
      void this.load();
    }
    this.show(token);
  }
  private token() {
    const { editor } = this.client;
    const { line, col } = editor.getCursor();
    const lines = editor.getLines().slice(0, line + 1);
    const text = [...lines.splice(0, line), lines[0]?.slice(0, col)].join("\n");
    const token = atToken(text) ?? this.goOn(text);
    return token && { ...token, text, id: `${editor.texts}:${token.before}` };
  }
  // In the folder taken last, or one above it, as if typed after the `@`.
  private goOn(text: string): Token | undefined {
    const { before = "", quote = "", texts } = this.opened ?? {};
    const typed = text.slice(before.length + quote.length);
    const end = quote ? /"/ : inQuotes.test(before) ? /["'\n]/ : /[\s"]/;
    const same =
      texts === this.client.editor.texts && text.startsWith(before + quote);
    return same && /[\\/]/.test(typed) && !end.test(typed)
      ? { before, quote, typed }
      : undefined;
  }
  private async load() {
    if (!this.loading && this.id !== undefined) {
      this.loading = true;
      this.until = Date.now() + 1000;
      this.files = await this.list(this.client.config.cwd);
      this.loading = false;
      this.again();
    }
  }
  // What arrives late is matched with the text as it is now. A list that the
  // user closed stays closed.
  private again() {
    const { menu, editor, redraw } = this.client;
    const token = this.token();
    if (token?.id === this.id && !menu.closed) {
      this.show(token);
      if (menu.waiting && !this.reading && editor.focused) {
        menu.play?.(menu.waiting);
      }
      redraw();
    }
  }
  private show(token?: Token) {
    const found = token ? this.find(token.typed) : [];
    const items = found.map((name) => {
      const description = name.endsWith("/") ? "folder" : "";
      return { name, description, group: "" };
    });
    this.client.menu.offer(items, ({ name }) => this.take(name));
  }
  private find(text: string) {
    const { paths, nested } = this.files;
    const { config, editor } = this.client;
    const { typed, base, dir } = place(text, config.cwd, nested, this.windows);
    this.folder = dir ? this.folder : undefined;
    const { folder, inside } = dir
      ? { folder: base, inside: this.read(dir) }
      : within(paths, base);
    const rest = typed.slice(folder ? base.length : 0);
    const found = rank(inside, rest).map((path) => folder + path);
    if (/^(?:~|\.\.)$/.test(typed)) {
      found.unshift(`${typed}/`);
    }
    return found.filter((path) => !editor.shellMode || harmless.test(path));
  }
  private read(dir: string) {
    if (this.folder?.dir !== dir) {
      const folder: Folder = (this.folder = { dir });
      this.until = Date.now() + 1000;
      void readFolder(dir).then((names) => {
        folder.paths = sorted(names);
        this.again();
      });
    }
    return this.folder.paths ?? [];
  }
  private take(path: string) {
    const { editor, menu } = this.client;
    const token = this.token();
    if (!token) {
      return;
    }
    const { before, quote, text } = token;
    const cmd = this.windows && /^\s*!!?\s*cmd:/i.test(text);
    const shell = editor.shellMode && (cmd ? "cmd" : "other");
    const value = pathText(path, token, shell);
    const folder = path.endsWith("/");
    const space = folder || inQuotes.test(before) ? "" : " ";
    editor.replace(text.length - before.length, value + space, !!quote);
    this.opened = undefined;
    if (folder) {
      const open = value.startsWith('"') ? '"' : "";
      this.opened = { before, quote: open, texts: editor.texts };
      if (open) {
        editor.handleInput("\u001b[D");
      }
    }
    menu.closed = false;
    this.look(true);
  }
}
