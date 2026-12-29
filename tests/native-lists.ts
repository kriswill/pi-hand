// The native client must find, cut, sort and list exactly as the TypeScript client
// does. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { attachCases } from "./native-attach.ts";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import {
  listFiles,
  parseGit,
  place,
  rank,
  sorted,
  within,
} from "../tui/at-files.ts";
import { response, reviewPrefix } from "../src/context/batch.ts";
import { atToken, cutMiddle, pathText } from "../tui/at-list.ts";
import { CommandMenu } from "../tui/commands.ts";
import { resolveShortSession } from "../tui/resume.ts";
import { oneLine, promptLine } from "../tui/session-file.ts";
import { middle, sessionItems } from "../tui/session-list.ts";
import { projectSessions } from "../tui/sessions.ts";
import { footerCases, optionCases } from "./native-options.ts";
import type { Json, JsonObject } from "../src/values.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-lists.ts NATIVE_CLIENT");
}
type Case = { ask: JsonObject; expected: Array<string> };
const cases: Array<Case> = [];
function same(ask: JsonObject, expected: Array<string>) {
  cases.push({ ask, expected });
}

// The same pseudo-random choices on every run.
let seed = 20_261_228;
function random(n: number) {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
}
const pick = (from: ReadonlyArray<string>) => from[random(from.length)] ?? "";
const several = (from: ReadonlyArray<string>, most: number) =>
  Array.from({ length: random(most + 1) }, () => pick(from)).join("");

const pieces = [
  ...Array.from("abcSRCv.-_ /~@!\"'`(<{[,:;#"),
  "src/",
  "./",
  "../",
  "~/",
  "\\",
  "valve",
  "Pump",
  ".ts",
  "é",
  "e\u0301",
  "É",
  "e\u0323\u0302",
  "ß",
  "水",
  "한",
  "\u1112\u1161\u11ab",
  "“",
  "「",
  "。",
  "—",
  "🙂",
  "👩‍💻",
  "\u00a0",
  "\u200b",
  "\u202e",
  "\ufeff",
  "\n",
  "\t",
  "\u0007",
  "\u001b[31m",
  "\u001b]0;x\u0007",
  " · fork ",
  "12",
];
optionCases(random, pick, same);
const plain = (text: string) => text.normalize("NFC").toLowerCase();
for (let i = 0; i < 4000; i++) {
  const text = several(pieces, 9);
  const size = random(24);
  same({ ask: "one_line", text }, [oneLine(text)]);
  same({ ask: "plain", text }, [plain(text)]);
  // Both get text that is already on one line.
  const line = oneLine(text);
  same({ ask: "middle", text: line, size }, [middle(line, size)]);
  // Bug 1 in TYPESCRIPT_BUGS.md.
  const last = Array.from(new Intl.Segmenter().segment(line)).at(-1)?.segment;
  if (line.includes("/") || last?.length === 1) {
    same({ ask: "cut_path", text: line, size: size + 4 }, [
      cutMiddle(line, size + 4),
    ]);
  }
  const token = atToken(text);
  same(
    { ask: "token", text },
    token ? [token.before, token.quote, token.typed] : [],
  );
  const before = pick(["", " ", "see ", '"', "(", "'", "\n"]);
  const quote = pick(["", '"']);
  const path = text.replaceAll(/["\p{Cc}]/gu, "");
  same({ ask: "path", text: path, before, quote: !!quote }, [
    pathText(path, { before, quote, typed: "" }),
  ]);
}
// Every accent that one character can hold, and every kind of character.
for (let c = 0xa0; c < 0x01_f0_00; c++) {
  if (c >= 0xac_00 && c < 0xe0_00) {
    continue;
  }
  const text = String.fromCodePoint(c);
  const apart = text.normalize("NFD");
  if (apart !== text && text.normalize("NFC") === text) {
    // Blood lowers the capital dotted I to one letter, JavaScript to two.
    if (text !== "İ") {
      same({ ask: "plain", text: apart }, [plain(text)]);
    }
  }
  if (/[\p{P}\p{Cf}\p{Z}]/u.test(text)) {
    same(
      { ask: "token", text: `${text}@a` },
      atToken(`${text}@a`) ? [text, "", "a"] : [],
    );
    same({ ask: "path", text: `a${text}`, before: "x ", quote: false }, [
      pathText(`a${text}`, { before: "x ", quote: "", typed: "" }),
    ]);
  }
}
for (const text of [
  '<skill name="audit" location="/x">\nRead.\n</skill>\n\n check  row 5 ',
  '<skill name="audit" location="/x">\nRead.\n</skill>',
  '<skill name="audit" location="/x">\nRead.\n</skill>\nmore',
  '<skill name="audit" location="/x">\na\n</skill>\n\nb\n</skill>',
  '<skill name="" location="/x">\nRead.\n</skill>',
  "plain\n text",
]) {
  same({ ask: "prompt_line", text }, [promptLine(text)]);
}

const cwds = [
  { cwd: "/work/orchard", windows: false },
  { cwd: String.raw`D:\orchard`, windows: true },
];
const home = execFileSync(process.execPath, ["-p", "os.homedir()"])
  .toString()
  .trim();
for (const raw of [
  "",
  ".",
  "..",
  "~",
  "a",
  "src/",
  "src/a",
  "./a",
  "././a",
  "./~/a",
  "./~",
  "~/",
  "~/n/a",
  "~//a",
  "/",
  "/etc/h",
  "//a/b",
  "../",
  "../../x",
  "a/../b",
  "a//../b",
  "lib/pump/",
  "LIB/Pump/x",
  "lib/pumps/",
  "C:/x/y",
  String.raw`c:\x\y`,
  String.raw`src\a`,
  "a/..",
  "..a/b",
  "/a",
]) {
  for (const { cwd, windows } of cwds) {
    const { typed, base, dir } = place(raw, cwd, ["lib/pump/"], windows);
    const folder = dir?.replace(/(?<=[^:\\/])[\\/]$/u, "");
    // Only the host's own flavor joins its home folder.
    if (!(windows && base.startsWith("~/"))) {
      same(
        { ask: "place", text: raw, cwd, home, nested: ["lib/pump/"], windows },
        [typed, base, folder ?? "inside"],
      );
    }
  }
}

const names = ["src", "Valve", "valve-a.ts", "docs", "café", "x y", "a", "水"];
for (let i = 0; i < 400; i++) {
  const all = Array.from({ length: random(60) }, () =>
    Array.from({ length: 1 + random(3) }, () => pick(names)).join("/"),
  );
  const paths = sorted(
    new Set([...all, ...all.map((p) => `${dirname(p)}/`)]),
  ).filter((p) => p !== "./");
  const text = pick([
    "",
    "va",
    "src/",
    "SRC/v",
    "docs/",
    "no/x",
    "cafe\u0301",
    "vts",
    "a/",
    "e",
  ]);
  const { typed, base } = place(text, "/work", [], false);
  const { folder, inside } = within(paths, base);
  same(
    { ask: "find", text, paths },
    rank(inside, typed.slice(folder ? base.length : 0)).map((p) => folder + p),
  );
  const rows = all.flatMap((path) => [
    pick([`H 100644 abc 0\t${path}`, `? ${path}`, `S 100644 abc 0\t${path}`]),
    ...(random(5) ? [] : [`R 100644 abc 0\t${path}`]),
    ...(random(9) ? [] : [`H 160000 abc 0\t${path}/sub`]),
    ...(random(9) ? [] : [`? ${path}/new/`, `? bad"${path}`]),
  ]);
  // Git lists what is in the index before what is gone from the disk.
  const text0 = `${rows.toSorted((a, b) => Number(a.startsWith("R")) - Number(b.startsWith("R"))).join("\0")}\0`;
  const git = parseGit(text0);
  const kept = git.paths.filter((path) => !/^~(?:\/|$)/.test(path));
  same({ ask: "git", text: text0 }, [...kept, "nested", ...git.nested]);
}

// Saved sessions on disk, in the folder where Pi keeps them.
const temp = realpathSync(mkdtempSync(join(tmpdir(), "native-lists-")));
const project = join(temp, "orchard");
mkdirSync(project);
process.env.PI_CODING_AGENT_DIR = join(temp, "agent");
const dir = SessionManager.create(project).getSessionDir();
mkdirSync(dir, { recursive: true });
const minute = 60_000;
const now = Date.now();
const uuid = (i: number) =>
  `01a2bb0c-d00f-7354-8ea8-${(((i * 0x9e_37_79_b9) % 2 ** 32) | 0) >>> 0}`
    .padEnd(36, "0")
    .slice(0, 36);
const file = (i: number) =>
  join(dir, i === 7 ? "own-name.jsonl" : `2026-12-27_${uuid(i)}.jsonl`);
const iso = (ago: number) => new Date(now - ago * minute).toISOString();
const titles = [
  "Valve B closes early",
  "Valve B closes early · fork 1",
  "水やり計画と収穫の予定 · fork 3",
  "Compare the pump log with the weather for the whole of the last year",
  "a\u202eb",
  "",
];
for (let i = 0; i < 24; i++) {
  // Half a minute, so that no time turns over between the two clients.
  const ago = 0.5 + random(5) * random(3000);
  const parent = i % 3 ? file(random(26)) : undefined;
  const lines: Array<Json> = [
    {
      type: "session",
      version: 3,
      id: uuid(i),
      timestamp: iso(ago),
      cwd: i === 9 ? temp : project,
      ...(parent && { parentSession: parent }),
    },
  ];
  for (let n = random(4); n > 0; n--) {
    const at = ago + random(3) * 400 - n - 300;
    const text = several(pieces, 9);
    lines.push({
      type: "message",
      timestamp: iso(at),
      message: {
        role: pick(["user", "assistant", "toolResult"]),
        content: pick(["", "text"])
          ? text
          : [{ type: "text", text }, { type: "image" }],
        ...(random(2) && { timestamp: Math.floor(now - at * minute) }),
      },
    });
  }
  lines.push({ type: "session_info", timestamp: iso(ago), name: pick(titles) });
  writeFileSync(
    file(i),
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n{"type":"mess`,
  );
}
writeFileSync(join(dir, "broken.jsonl"), "not json\n");
// Links are not Pi's files, and are not opened for an ID either.
if (process.platform !== "win32") {
  writeFileSync(join(temp, "far.jsonl"), readFileSync(file(2)));
  symlinkSync(join(temp, "far.jsonl"), join(dir, "link.jsonl"));
  linkSync(join(temp, "far.jsonl"), join(dir, "hard.jsonl"));
  const child = {
    type: "session",
    id: uuid(90),
    timestamp: iso(1),
    cwd: project,
    parentSession: join(dir, "link.jsonl"),
  };
  writeFileSync(
    file(90),
    `${JSON.stringify(child)}\n{"type":"message","message":{"role":"user"}}\n`,
  );
}
writeFileSync(join(dir, "other.txt"), "x");
async function rows(
  current: string,
  width: number,
  filter: string,
  down: number,
) {
  const listed = await projectSessions(project, current);
  const read = Promise.withResolvers<void>();
  const saved = sessionItems(listed, () => read.resolve());
  const menu = new CommandMenu(() => 40);
  const others = Array.from(saved).filter(([, s]) => !s.current);
  menu.choose(
    "Resume",
    Array.from(saved.keys()),
    () => {},
    others.toSorted(([, a], [, b]) => b.at - a.at)[0]?.[0],
  );
  menu.change(filter);
  for (let i = 0; i < down; i++) {
    menu.handle(
      "\u001b[B",
      "",
      () => {},
      () => {},
    );
  }
  if (menu.render(width).some((row) => row.includes("Reading the latest"))) {
    await read.promise;
  }
  return menu.render(width).map((row) => stripTerminalSequences(row).trimEnd());
}
for (const [i, width] of [110, 80, 60, 46, 36].entries()) {
  for (let down = 0; down < 24; down += 3) {
    for (const filter of ["", "fork 1", "zzz"]) {
      const current = uuid(i * 2);
      same(
        { ask: "sessions", current, width, filter, down },
        await rows(current, width, filter, down),
      );
    }
  }
}
for (const text of [
  uuid(3),
  uuid(3).slice(-8),
  uuid(4).slice(-12),
  "1234",
  "zzzzzzzz",
  "00000000",
  uuid(9),
  uuid(99),
]) {
  let expected: Array<string>;
  try {
    const { path, id } = resolveShortSession(project, text);
    expected = [path, id];
  } catch (error) {
    expected = [error instanceof Error ? error.message : String(error)];
  }
  same({ ask: "resume", text }, expected);
}

for (const title of ["Exclude 2?", 'é \n\t“quoted” \\ "x"', "漢字 🏳️‍🌈"]) {
  const challenge = `${reviewPrefix}${title.length}`;
  same({ ask: "approval", challenge, text: title }, [
    response(challenge, title),
  ]);
}

attachCases(random, pick, same, project);
footerCases(random, same);

async function compare(
  list: Array<Case>,
  cwd: string,
  path = process.env.PATH,
) {
  const run = Bun.spawn([client ?? "", "--check-lists"], {
    cwd,
    // Not the one that Bun started with.
    env: { ...process.env, PATH: path },
    stdin: new TextEncoder().encode(
      list.map(({ ask }) => `${JSON.stringify(ask)}\n`).join(""),
    ),
    stdout: "pipe",
    stderr: "pipe",
  });
  const lines = (await new Response(run.stdout).text()).trimEnd().split("\n");
  const problems = await new Response(run.stderr).text();
  const wrong = list.flatMap(({ ask, expected }, i) =>
    lines[i] && Bun.deepEquals(JSON.parse(lines[i]), expected)
      ? []
      : [
          `${JSON.stringify(ask).slice(0, 400)}\n  TypeScript: ${JSON.stringify(expected)}\n  native:     ${lines[i]}`,
        ],
  );
  if ((await run.exited) !== 0 || wrong.length) {
    throw Error(
      `${wrong.length} of ${list.length} answers differ\n${wrong.slice(0, 8).join("\n")}\n${problems}`,
    );
  }
  return list.length;
}
function script(at: string, text: string) {
  mkdirSync(at, { recursive: true });
  writeFileSync(join(at, "git"), `#!/bin/sh\n${text}\n`);
  chmodSync(join(at, "git"), 0o755);
}
// A git in the project is never started. Another one learns not to fetch.
async function planted() {
  const cwd = join(temp, "planted");
  mkdirSync(join(cwd, ".git"), { recursive: true });
  mkdirSync(join(cwd, "sub/bin"), { recursive: true });
  const ran = join(temp, "ran");
  script(cwd, `: > '${ran}'`);
  script(join(cwd, "sub/bin"), `: > '${ran}'`);
  const trusted = join(temp, "trusted");
  const env = join(temp, "env");
  script(
    trusted,
    `echo "$GIT_NO_LAZY_FETCH $GIT_ALLOW_PROTOCOL $2" > '${env}'`,
  );
  const path = [cwd, `${cwd}/`, `${cwd}/sub/..`, `${cwd}/sub/bin`, "."];
  const run = Bun.spawnSync([client ?? "", "--check-lists"], {
    cwd: join(cwd, "sub"),
    env: { ...process.env, PATH: [...path, trusted].join(":") },
    stdin: new TextEncoder().encode('{"ask":"files"}\n'),
  });
  assert.equal(run.exitCode, 0);
  assert.ok(!existsSync(ran), "the project's git ran");
  assert.equal(readFileSync(env, "utf8"), "1 none core.fsmonitor=false\n");
  // A linked folder is not walked.
  const linked = join(temp, "linked");
  mkdirSync(linked);
  writeFileSync(join(linked, "a"), "x");
  symlinkSync(trusted, join(linked, "out"));
  const { paths } = await listFiles(linked, "");
  assert.deepEqual(paths, ["a", "out"]);
  await compare([{ ask: { ask: "files" }, expected: paths }], linked, "");
}
// A real folder, listed by Git, inside a repository that ignores it, and without Git.
async function folders() {
  const list: Array<Promise<number>> = [];
  for (const git of [true, false]) {
    const cwd = join(temp, git ? "with-git" : "without-git");
    for (const path of [
      "a.md",
      "src/pump.ts",
      "~/x",
      "my notes/9.md",
      "node_modules/x/y.js",
      "é/ü",
      "gone.ts",
    ]) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), "x");
    }
    if (git) {
      writeFileSync(join(cwd, ".gitignore"), "node_modules\n");
      const run = (...args: Array<string>) =>
        execFileSync("git", args, { cwd, stdio: "ignore" });
      run("init", "-q");
      run("add", "-A");
      rmSync(join(cwd, "gone.ts"));
      const ignored = join(cwd, "node_modules/x");
      list.push(
        compare(
          [
            {
              ask: { ask: "files" },
              expected: (await listFiles(ignored)).paths,
            },
          ],
          ignored,
        ),
      );
    }
    list.push(
      compare(
        [{ ask: { ask: "files" }, expected: (await listFiles(cwd)).paths }],
        cwd,
      ),
    );
  }
  return (await Promise.all(list)).length;
}
try {
  const [answers, listed] = await Promise.all([
    compare(cases, project),
    folders(),
    process.platform === "win32" ? undefined : planted(),
  ]);
  console.log(
    `Lists: ${answers} answers and ${listed} folders alike in both clients.`,
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
