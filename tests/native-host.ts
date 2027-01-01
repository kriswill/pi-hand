// What only the native client reads for itself: the project's files, and saved sessions. It
// must find what the TypeScript client does. And it must not believe all that a terminal
// says of its size. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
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
import { dirname, join, resolve } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { Json, JsonObject } from "../src/values.ts";
import { listFiles } from "../tui/at-files.ts";
import { isolatedEnv } from "../tui/platform.ts";
import { resolveShortSession } from "../tui/resume.ts";
import { projectSessions } from "../tui/sessions.ts";
import { nativeTerminal } from "./wasm-terminal.ts";

const [given] = process.argv.slice(2);
if (!given) {
  throw Error("usage: native-host.ts PROGRAM");
}
const client = resolve(given);
const temp = realpathSync(mkdtempSync(join(tmpdir(), "hand-host-")));
const agent = join(temp, "agent");
process.env.PI_CODING_AGENT_DIR = agent;

function strings(value: unknown) {
  assert.ok(Array.isArray(value));
  return value.map(String);
}
async function answers(
  asks: Array<JsonObject>,
  cwd: string,
  PATH = process.env.PATH,
) {
  const run = Bun.spawn([client, "--check-lists"], {
    cwd,
    // Not the one that Bun started with.
    env: { ...process.env, PATH },
    stdin: new Blob(asks.map((ask) => `${JSON.stringify(ask)}\n`)),
    stdout: "pipe",
    stderr: "inherit",
  });
  const lines = (await new Response(run.stdout).text()).trimEnd().split("\n");
  assert.equal(await run.exited, 0);
  return lines.map((line) => strings(JSON.parse(line)));
}
function write(cwd: string, files: Array<string>) {
  for (const file of files) {
    mkdirSync(dirname(join(cwd, file)), { recursive: true });
    writeFileSync(join(cwd, file), "x");
  }
}
async function sameFiles(cwd: string, path = process.env.PATH) {
  const { paths } = await listFiles(cwd, path);
  assert.deepEqual(await answers([{ ask: "files" }], cwd, path), [paths], cwd);
  return paths;
}
const git = (cwd: string, ...args: Array<string>) =>
  execFileSync("git", args, { cwd, stdio: "ignore" });

/** Listed by Git, in a folder that a repository ignores, and without Git. */
async function folders() {
  const files = ["a.md", "src/pump.ts", "~/x", "my notes/9.md", "é/ü"];
  const all = [...files, "node_modules/x/y.js", "gone.ts"];
  const [listed, walked] = [join(temp, "listed"), join(temp, "walked")];
  write(listed, all);
  write(walked, all);
  writeFileSync(join(listed, ".gitignore"), "node_modules\n");
  git(listed, "init", "-q");
  git(listed, "add", "-A");
  rmSync(join(listed, "gone.ts"));
  const found = await Promise.all([
    sameFiles(listed),
    sameFiles(join(listed, "node_modules/x")),
    sameFiles(walked),
  ]);
  assert.ok(found.every((paths) => paths.length));
}
function script(folder: string, text: string) {
  writeFileSync(join(folder, "git"), `#!/bin/sh\n${text}\n`);
  chmodSync(join(folder, "git"), 0o755);
}
/** A git in the project is never started. Another one learns not to fetch. */
async function planted() {
  const cwd = join(temp, "planted");
  const [ran, env, trusted] = [
    join(temp, "ran"),
    join(temp, "env"),
    join(temp, "trusted"),
  ];
  write(cwd, [".git/HEAD", "sub/bin/other"]);
  mkdirSync(trusted);
  script(cwd, `: > '${ran}'`);
  script(join(cwd, "sub/bin"), `: > '${ran}'`);
  const said = '"$GIT_NO_LAZY_FETCH $GIT_ALLOW_PROTOCOL $2"';
  script(trusted, `echo ${said} > '${env}'`);
  const path = [cwd, `${cwd}/`, `${cwd}/sub/..`, `${cwd}/sub/bin`, "."];
  await answers(
    [{ ask: "files" }],
    join(cwd, "sub"),
    [...path, trusted].join(":"),
  );
  assert.ok(!existsSync(ran), "the project's git ran");
  assert.equal(readFileSync(env, "utf8"), "1 none core.fsmonitor=false\n");
  // A linked folder is not walked.
  const linked = join(temp, "linked");
  write(linked, ["a"]);
  symlinkSync(trusted, join(linked, "out"));
  assert.deepEqual(await sameFiles(linked, ""), ["a", "out"]);
}

const uuid = (i: number) =>
  `01a2bb0c-d00f-7354-8ea8-${String(i * 7_654_321).padStart(12, "0")}`;
function save(at: string, lines: Array<Json>) {
  // Pi may be in the middle of the last line.
  const text = lines.map((line) => JSON.stringify(line)).join("\n");
  writeFileSync(at, `${text}\n{"type":"mess`);
}
function saveSessions(project: string, dir: string) {
  const file = (i: number) => join(dir, `2026-12-27_${uuid(i)}.jsonl`);
  const names = ["Valve B", "水やり計画 · fork 1", "a\u202eb", ""];
  for (let i = 1; i < 16; i++) {
    const timestamp = new Date(Date.now() - i * 7_000_000).toISOString();
    save(file(i), [
      {
        type: "session",
        version: 3,
        id: uuid(i),
        timestamp,
        // One of another project.
        cwd: i === 9 ? temp : project,
        ...(i % 3 === 0 && { parentSession: file(i - 2) }),
      },
      ...(i === 5
        ? []
        : [
            {
              type: "message",
              timestamp,
              message: { role: "user", content: `Ask ${i}` },
            },
          ]),
      {
        type: "session_info",
        timestamp,
        name: names[i % names.length] ?? "",
      },
    ]);
  }
  writeFileSync(join(dir, "broken.jsonl"), "not json\n");
  // Links are not Pi's files, and are not opened for an ID either.
  if (process.platform !== "win32") {
    writeFileSync(join(temp, "far.jsonl"), readFileSync(file(2)));
    symlinkSync(join(temp, "far.jsonl"), join(dir, `x_${uuid(40)}.jsonl`));
    linkSync(join(temp, "far.jsonl"), join(dir, `x_${uuid(41)}.jsonl`));
  }
}
async function saved() {
  const project = join(temp, "orchard");
  mkdirSync(project);
  const dir = SessionManager.create(project).getSessionDir();
  mkdirSync(dir, { recursive: true });
  saveSessions(project, dir);
  const [current, ...wanted] = [3, 1, 9, 40, 41, 77].map(uuid);
  const texts = [...wanted, uuid(4).slice(-8), "0", "", "../x"];
  const expected: Array<Array<string>> = [
    (await projectSessions(project, current ?? "")).map((s) =>
      [s.path, s.id, s.short, s.name ?? "", s.at, s.current].join("|"),
    ),
  ];
  assert.ok((expected[0]?.length ?? 0) > 10);
  for (const text of texts) {
    try {
      const { path, id } = resolveShortSession(project, text);
      expected.push([path, id]);
    } catch (error) {
      expected.push([error instanceof Error ? error.message : String(error)]);
    }
  }
  const asks = texts.map((text) => ({ ask: "resume", text }));
  assert.deepEqual(
    await answers(
      [{ ask: "sessions", current: current ?? "" }, ...asks],
      project,
    ),
    expected,
  );
}

/** herdr can be open on several computers, each with its own size of window and cell. Only the
 * system knows the real one, and the mouse is never asked for pixels. */
async function sizes() {
  const cwd = join(temp, "sizes");
  mkdirSync(cwd);
  const terminal = await nativeTerminal(
    [client],
    cwd,
    {
      ...isolatedEnv(temp, agent),
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(import.meta.dir, "fake-pi.ts"),
      PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
      FAKE_LOG: join(temp, "log"),
      SSH_TTY: "/dev/pts/0",
    },
    { cols: 100, rows: 30 },
  );
  const { keys, raw, screen, waitFor } = terminal;
  try {
    await waitFor("Ask anything");
    keys("\u001b[?1016;2$y", "\u001b[48;12;40;216;360t");
    keys("hello");
    await waitFor("› hello");
    const rows = screen().split("\n");
    assert.ok(rows.includes("─".repeat(100)), screen());
    const row = rows.findLastIndex((line) => line.startsWith("› "));
    keys(`\u001b[<0;3;${row + 1}M\u001b[<0;3;${row + 1}m`, "X");
    await waitFor("› Xhello");
    assert.ok(!raw().includes("\u001b[?1016h"), "asked for pixels");
  } catch (error) {
    throw Error(`${String(error)}\n${screen()}`, { cause: error });
  } finally {
    await terminal.close();
  }
}

try {
  const posix = process.platform !== "win32";
  await Promise.all([
    folders(),
    saved(),
    ...(posix ? [planted(), sizes()] : []),
  ]);
  console.log("Native host: files, sessions and sizes passed.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
