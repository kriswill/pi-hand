// `@` in the prompt: the list of files, and the path of the one that is taken.
import { homedir } from "node:os";
import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { listFiles, place, rank, readFolder, sorted } from "./at-files.ts";
import type { CommandMenu, Item } from "./commands.ts";
import type { makeEditor } from "./input.ts";

type Editor = ReturnType<typeof makeEditor>;
// `before` and `typed` are the text around the `@`, from the start of the draft.
type Token = { start: number; before: string; quote: string; typed: string };

const atWord =
  /(?:^|[\s"'`<，。、；：！？\p{Ps}\p{Pi}])@(?:(")([^"]*)|([^\s"]*))$/u;
export function atToken(text: string): Token | undefined {
  const found = atWord.exec(text);
  if (!found) {
    return;
  }
  const [, quote = "", inside = "", plain = ""] = found;
  const typed = inside || plain;
  const start = text.length - typed.length - quote.length - 1;
  return { start, before: text.slice(0, start), quote, typed };
}

// Pi's rules (buildCompletionValue): a path must not read as "!" or "/command".
// Here any absolute path that starts the prompt would. The user closes a quote
// of their own.
export function pathText(path: string, { before, quote }: Token) {
  const text = path.startsWith("!") ? `./${path}` : path;
  const command = before.trim() ? /^\/[^/]+$/ : /^\//;
  const quoted = quote || /\s|(?![!-~])\p{P}/u.test(text) || command.test(text);
  return quoted && !before.endsWith('"') ? `"${text}"` : text;
}
// After "!" a shell reads more characters, and "~" only without quotes.
export function shellText(path: string, token: Token) {
  const text = path.startsWith("-") ? `./${path}` : path;
  if (!token.quote && !/[\s;&|<>()*?[\]{}'#!^%]/.test(text)) {
    return pathText(text, token);
  }
  const home = homedir().replaceAll("\\", "/");
  return pathText(
    text.replace(/^~(?=\/)/, () => home),
    {
      ...token,
      quote: '"',
    },
  );
}

function cutMiddle(path: string, width: number) {
  const size = visibleWidth(path);
  if (size <= width) {
    return path;
  }
  const name = path.slice(path.lastIndexOf("/", path.length - 2));
  const room = Math.max(0, width - 1);
  const most = Math.min(Math.floor(room / 2), room - visibleWidth(name));
  const head = Math.max(0, most);
  const end = sliceByColumn(path, size - room + head, room - head, true);
  return `${sliceByColumn(path, 0, head, true)}…${end}`;
}
function item(name: string): Item {
  const description = name.endsWith("/") ? "folder" : "";
  const row = (width: number, shown: ReadonlyArray<Item>) => {
    const longest = Math.max(...shown.map((x) => visibleWidth(x.name)));
    const pad = Math.min(Math.floor(width / 2), longest + 3);
    const label = cutMiddle(name, description ? width - 8 : width);
    const gap = " ".repeat(Math.max(2, pad - visibleWidth(label)));
    return [description ? label + gap : label, description] as const;
  };
  return { name, description, group: "", row };
}

export class FileList {
  // Which `@` the list is for. A new one lists the files again.
  private id?: string;
  private files = { paths: new Array<string>(), nested: new Array<string>() };
  private folder?: { dir: string; paths: Array<string> };
  // The folder taken last. Its `@` is gone, but the user can go on in it.
  private opened?: Token & { line: number };
  private loading = false;
  private missed = false;
  constructor(
    private readonly editor: Editor,
    private readonly menu: CommandMenu,
    private readonly redraw: () => void,
    private readonly cwd: string,
    private readonly list = listFiles,
  ) {}
  // After every key and click. Only typing opens the list.
  look(typed: boolean) {
    const { menu } = this;
    if (menu.choosing || (!typed && !menu.listing)) {
      return;
    }
    const token = this.token();
    if (this.id !== token?.id) {
      this.id = token?.id;
      this.folder = undefined;
      if (token) {
        void this.load();
      }
    }
    this.show(token);
  }
  private token() {
    const { editor, opened } = this;
    const { line, col } = editor.getCursor();
    const lines = editor.getLines();
    const text = (lines[line] ?? "").slice(0, col);
    let token = atToken(text);
    if (opened) {
      const { start, before, quote, typed } = opened;
      const more = text.slice(start + quote.length + typed.length);
      const same = text.startsWith(before + quote + typed);
      if (opened.line === line && same && !/[\s"]/.test(more)) {
        token = { ...opened, typed: typed + more };
      } else {
        this.opened = undefined;
      }
    }
    if (!token) {
      return;
    }
    const before = [...lines.slice(0, line), token.before].join("\n");
    return { ...token, id: `${editor.draft}:${before}`, line, all: before };
  }
  private async load() {
    if (!this.loading) {
      this.loading = true;
      this.files = await this.list(this.cwd).catch(() => this.files);
      this.loading = false;
      this.again();
    }
  }
  // What arrives late is matched with the text as it is now. A list that the
  // user closed stays closed.
  private again() {
    const token = this.token();
    if (token?.id === this.id && (this.menu.listing || this.missed)) {
      this.show(token);
      this.redraw();
    }
  }
  private show(token: ReturnType<FileList["token"]>) {
    const found = token ? this.find(token.typed) : [];
    this.missed = !!token && !found.length;
    this.menu.offer(found.map(item), ({ name }) => this.take(name));
  }
  private find(text: string) {
    const { paths, nested } = this.files;
    const { typed, base, dir } = place(text, this.cwd, nested);
    const found = dir
      ? rank(this.read(dir), typed.slice(base.length)).map((x) => base + x)
      : rank(paths, typed);
    if (/^(?:~|\.\.)$/.test(typed)) {
      found.unshift(`${typed}/`);
    }
    // In a shell these run a command even between quotes.
    return this.editor.shellMode
      ? found.filter((path) => !/[$`\\]/.test(path))
      : found;
  }
  private read(dir: string) {
    if (this.folder?.dir !== dir) {
      const folder = { dir, paths: new Array<string>() };
      this.folder = folder;
      void readFolder(dir).then((names) => {
        folder.paths = sorted(names);
        if (this.folder === folder) {
          this.again();
        }
      });
    }
    return this.folder.paths;
  }
  private take(path: string) {
    const { editor } = this;
    const token = this.token();
    if (!token) {
      return;
    }
    const { start, quote, line, all, before } = token;
    const form = editor.shellMode ? shellText : pathText;
    const text = form(path, { ...token, before: all });
    const folder = path.endsWith("/");
    editor.replace(start, folder ? text : `${text} `, !!quote);
    if (folder) {
      const [, open = "", typed = ""] = /^("?)([^"]*)/.exec(text) ?? [];
      this.opened = { start, before, quote: open, typed, line };
      if (open) {
        editor.handleInput("\u001b[D");
      }
    }
    this.look(true);
  }
}
