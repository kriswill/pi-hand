// /resume on made-up files: what belongs together, and what a row and the two
// lines below it say.
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { CommandMenu } from "../tui/commands.ts";
import { middle, sessionItems, when } from "../tui/session-list.ts";
import type { Saved } from "../tui/session-list.ts";
import { findOrigin } from "../tui/session-file.ts";
import { projectSessions } from "../tui/sessions.ts";
import { required } from "./required.ts";

const old = process.env.PI_CODING_AGENT_DIR;
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-forks-")));
const cwd = join(home, "orchard");
let dir = "";
beforeAll(() => {
  process.env.PI_CODING_AGENT_DIR = join(home, "agent");
  mkdirSync(cwd);
  dir = SessionManager.create(cwd).getSessionDir();
});
afterAll(() => {
  if (old === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = old;
  }
  rmSync(home, { recursive: true, force: true });
});

const minute = 60_000;
const now = Date.now();
const uuid = (end: string) => `01a2bb0c-d00f-7354-8ea8-1a5f${end}`;
const path = (end: string) => join(dir, `2026-12-27_${uuid(end)}.jsonl`);
type Entry = { ago: number; role?: string; text?: string; more?: object };
type Plan = { parent?: string; name?: string; ago: number };
const stamp = (minutes: number) =>
  new Date(now - minutes * minute).toISOString();
function save(end: string, { parent, name, ago }: Plan, list: Array<Entry>) {
  mkdirSync(dir, { recursive: true });
  const rows = list.map(({ ago: at, role = "user", text = "", more }, i) => ({
    type: "message",
    id: `e${i}`,
    parentId: i ? `e${i - 1}` : null,
    timestamp: stamp(at),
    message: {
      role,
      content: [{ type: "text", text }],
      timestamp: now - at * minute,
      ...more,
    },
  }));
  const lines = [
    {
      type: "session",
      version: 3,
      id: uuid(end),
      timestamp: stamp(ago),
      cwd,
      parentSession: parent,
    },
    ...rows,
    ...(name
      ? [
          {
            type: "session_info",
            id: "n",
            parentId: null,
            timestamp: stamp(ago),
            name,
          },
        ]
      : []),
  ];
  writeFileSync(
    path(end),
    lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
  );
}
const say = (ago: number, text: string): Entry => ({ ago, text });
const plain = (rows: Array<string>) => rows.map(stripTerminalSequences);

// The family from the design: an original, two forks, and a fork of a fork.
function orchard() {
  rmSync(dir, { recursive: true, force: true });
  const name = "Valve B closes early";
  const copied = [say(3000, "Copied.")];
  save("1f578503", { name, ago: 4000 }, copied);
  save(
    "99923ccc",
    { name: `${name} · fork 1`, parent: path("1f578503"), ago: 20 },
    [...copied, say(8, "Row 5.")],
  );
  save("fde7ca96", { name: "Try row 9", parent: path("99923ccc"), ago: 7 }, [
    ...copied,
    say(2, "Try row 9 instead."),
  ]);
  save(
    "7be01c52",
    { name: "Plan without the weather", parent: path("1f578503"), ago: 1500 },
    copied,
  );
  save("0d40c104", { name: "Watering plan", ago: 5000 }, [say(200, "Plan.")]);
}
async function picker(active = "99923ccc", rows = 30) {
  const sessions = await projectSessions(cwd, uuid(active));
  const changed = Promise.withResolvers<void>();
  const saved = sessionItems(sessions, () => changed.resolve());
  const menu = new CommandMenu(() => rows);
  const items = Array.from(saved.keys());
  const chosen: Array<Saved | undefined> = [];
  menu.choose("Resume", items, (_, item) => chosen.push(saved.get(item)));
  return { sessions, menu, chosen, read: changed.promise };
}
const press = (menu: CommandMenu, key: string) =>
  menu.handle(
    key,
    "",
    () => {},
    () => {},
  );

test("families stay together: the original, its forks and theirs, last used first", async () => {
  orchard();
  const { menu } = await picker();
  const rows = plain(menu.render(110)).slice(1, 6);
  expect(rows.map((row) => row.slice(3, 11))).toEqual([
    "1f578503",
    "99923ccc",
    "fde7ca96",
    "7be01c52",
    "0d40c104",
  ]);
  expect(rows[0]).toStartWith(" ❯ 1f578503  Valve B closes early  ");
  expect(rows[1]).toMatch(
    /^ {3}99923ccc {2}└ Valve B closes early · fork 1 {2}8 min ago · fork of 1f578503 · current$/u,
  );
  expect(rows[2]).toMatch(/└ Try row 9 +2 min ago · fork of 99923ccc$/u);
  expect(rows[3]).toMatch(/└ Plan without the weather .*fork of 1f578503$/u);
  expect(rows[4]).not.toContain("└");
});

test("a fresh fork counts as used when it was made, not when its copy was", async () => {
  orchard();
  save("aaaaaaaa", { parent: path("0d40c104"), ago: 0 }, [say(200, "Plan.")]);
  const [first, second] = await projectSessions(cwd, "none");
  expect([first?.short, second?.short]).toEqual(["0d40c104", "aaaaaaaa"]);
  expect(second?.name).toBeUndefined();
});

test("no width wraps a row, cuts an ID or hides which fork it is", async () => {
  orchard();
  for (const width of [100, 80, 56]) {
    const { menu } = await picker();
    const rows = plain(menu.render(width));
    expect(Math.max(...rows.map(visibleWidth))).toBeLessThanOrEqual(width);
    const text = rows.join("\n");
    for (const mark of [
      / 1f578503 {2}Valve B closes early/u,
      / 99923ccc {2}└ Valve B .* · fork 1 .*current$/mu,
      / fde7ca96 {2}└ Try row 9 .*fork of 99923ccc$/mu,
      / 7be01c52 {2}└ Plan .*fork of 1f578503$/mu,
    ]) {
      expect(text).toMatch(mark);
    }
  }
  expect(middle("Valve B closes early · fork 12", 16)).toBe("Valve… · fork 12");
  expect(middle("A long name without a number", 13)).toBe("A long n…mber");
  expect(visibleWidth(middle("水やり計画と収穫の予定 · fork 3", 17))).toBe(16);
});

async function forkRows(width: number) {
  const { menu } = await picker();
  const [, , open, next, other] = plain(menu.render(width));
  // Rows by latest activity: the fork of the open one is between the two.
  return [open, next, other].map((row) => required(row).slice(13).trimEnd());
}
test("a name keeps 16 columns: first the time makes room, then the relation", async () => {
  orchard();
  const long = "Compare the pump log with the weather ".repeat(4).slice(0, 120);
  save("99923ccc", { name: long, parent: path("1f578503"), ago: 20 }, [
    say(8, "Row 5."),
  ]);
  save("7be01c52", { name: long, parent: path("1f578503"), ago: 1500 }, [
    say(3000, "Copied."),
  ]);
  const [wide] = await forkRows(100);
  expect(wide).toMatch(
    /^└ .{30,} {2}8 min ago · started from 1f578503 · current$/u,
  );
  const [middling] = await forkRows(66);
  expect(middling).toMatch(/^└ .{16,} {2}started from 1f578503 · current$/u);
  const [open, short, other] = await forkRows(44);
  expect(open).toMatch(/^└ .{16,} {2}current$/u);
  expect(short).toMatch(/^└ Try row 9 +fork of 99923ccc$/u);
  expect(other).toMatch(/^└ .{16,}$/u);
});

test("filtering by name or ID shows matches only, in order, with their relation", async () => {
  orchard();
  const { menu } = await picker();
  const shown = (text: string) => {
    menu.change(text);
    return plain(menu.render(100)).filter((row) =>
      /^ [ ❯] [0-9a-f]{8}/u.test(row),
    );
  };
  expect(shown("valve").map((row) => row.slice(3, 11))).toEqual([
    "1f578503",
    "99923ccc",
  ]);
  expect(shown("7BE0")).toHaveLength(1);
  expect(shown("7BE0")[0]).toMatch(/7be01c52 {2}Plan.*fork of 1f578503/u);
  // Not every row with a 1 in its ID.
  expect(shown("fork 1")).toHaveLength(1);
  expect(shown("nothing like it")).toEqual([]);
});

test("the open session is marked in words, apart from the selection", async () => {
  orchard();
  const { menu, chosen } = await picker();
  press(menu, "\u001b[B");
  const row = required(plain(menu.render(110))[2]);
  expect(row).toStartWith(" ❯ 99923ccc");
  expect(row).toEndWith("current");
  press(menu, "\r");
  expect(chosen[0]?.current).toBe(true);
});

async function below(end: string, width = 100) {
  const { menu, sessions, read } = await picker("none");
  const steps = sessions.findIndex(({ short }) => short === end);
  for (let i = 0; i < steps; i++) {
    press(menu, "\u001b[B");
  }
  menu.render(width);
  await read;
  return plain(menu.render(width)).slice(1 + sessions.length, -1);
}

test("the selected fork shows its original and only a prompt of its own", async () => {
  orchard();
  expect(await below("99923ccc")).toEqual([
    " Fork of 1f578503 · Valve B closes early",
    " Latest prompt: Row 5.",
  ]);
  expect(await below("7be01c52")).toEqual([
    " Fork of 1f578503 · Valve B closes early",
    " No new prompts since the fork",
  ]);
  expect(await below("0d40c104")).toEqual([" Latest prompt: Plan."]);
});

test("the latest prompt is one clean line, never a system message or a !! command", async () => {
  orchard();
  save("bbbbbbbb", { ago: 9 }, [
    say(8, "Mine\n\u001b[31mred\u0007 \u202Eback " + "long ".repeat(40)),
    { ago: 7, role: "system", text: "SYSTEM" },
    {
      ago: 6,
      role: "bashExecution",
      more: { command: "SECRET", output: "SECRET", excludeFromContext: true },
    },
    { ago: 5, role: "custom", text: "CUSTOM" },
  ]);
  const [line, ...rest] = await below("bbbbbbbb", 56);
  expect(rest).toEqual([]);
  expect(line).toMatch(/^ Latest prompt: Mine red back long .*…$/u);
  expect(visibleWidth(required(line))).toBe(56);
  save("cccccccc", { ago: 1 }, [
    { ago: 0, more: { content: [{ type: "image", data: "", mimeType: "" }] } },
  ]);
  expect(await below("cccccccc")).toEqual([
    " Latest prompt: a picture without text",
  ]);
});

test("a late answer never shows for another row", async () => {
  orchard();
  const { menu, read } = await picker("none");
  menu.render(100);
  press(menu, "\u001b[B");
  expect(plain(menu.render(100)).join("\n")).toContain("Reading the latest");
  await read;
  const text = plain(menu.render(100)).join("\n");
  expect(text).toContain("Latest prompt: Row 5.");
  expect(text).not.toContain("Copied.");
});

test("an original that is not listed is named by its ID, and never called deleted", async () => {
  orchard();
  rmSync(path("1f578503"));
  expect(await below("7be01c52")).toEqual([
    " Fork of 1f578503 · Original not in this project",
    " No new prompts since the fork",
  ]);
  const { menu } = await picker();
  const text = plain(menu.render(110)).join("\n");
  expect(text).toMatch(/7be01c52 {2}Plan .*fork of 1f578503$/mu);
  expect(text).not.toMatch(/delet/iu);
});

test("a session that copied nothing was started from another one", async () => {
  orchard();
  save("dddddddd", { parent: path("1f578503"), ago: 9 }, [say(3, "New.")]);
  expect(await below("dddddddd")).toEqual([
    " Started from 1f578503 · Valve B closes early",
    " Latest prompt: New.",
  ]);
  const { menu } = await picker();
  expect(plain(menu.render(110)).join("\n")).toMatch(
    /dddddddd {2}└ Unnamed .*3 min ago · started from 1f578503$/mu,
  );
});

test("files that claim to come from each other are all listed once", async () => {
  rmSync(dir, { recursive: true, force: true });
  save("aaaaaaaa", { parent: path("bbbbbbbb"), ago: 5 }, [say(9, "A")]);
  save("bbbbbbbb", { parent: path("aaaaaaaa"), ago: 4 }, [say(9, "B")]);
  save("cccccccc", { parent: path("cccccccc"), ago: 3 }, [say(9, "C")]);
  const sessions = await projectSessions(cwd, "none");
  expect(sessions.map(({ short }) => short).sort()).toEqual([
    "aaaaaaaa",
    "bbbbbbbb",
    "cccccccc",
  ]);
});

test("times are local: now, minutes, today, yesterday, then a date", () => {
  const noon = new Date(2026, 11, 27, 12, 30).getTime();
  const at = (...time: [number, number, number]) =>
    when(new Date(2026, 11, ...time).getTime(), noon);
  expect(at(27, 12, 30)).toBe("now");
  expect(at(27, 12, 31)).toBe("now");
  expect(at(27, 12, 22)).toBe("8 min ago");
  expect(at(27, 9, 5)).toBe("today 09:05");
  expect(at(26, 21, 23)).toBe("yesterday 21:23");
  expect(at(25, 23, 59)).toBe("2026-12-25");
});

test("an original with a file name of its own is named by its ID in both places", async () => {
  orchard();
  const other = join(dir, "other.jsonl");
  renameSync(path("1f578503"), other);
  save("7be01c52", { parent: other, ago: 1500 }, [say(3000, "Copied.")]);
  const origin = { id: "1f578503", name: "Valve B closes early", copied: true };
  expect(await findOrigin(cwd, path("7be01c52"))).toEqual(origin);
  // Of another folder's session, so it is not in the list.
  const text = readFileSync(other, "utf8");
  writeFileSync(other, text.replace(JSON.stringify(cwd), '"/elsewhere"'));
  const listed = await projectSessions(cwd, "none");
  expect(listed.find(({ short }) => short === "7be01c52")?.origin).toEqual({
    ...origin,
    name: "Original not in this project",
  });
});
