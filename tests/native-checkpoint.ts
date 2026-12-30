// The checkpoint commands must judge, show and restore a file exactly as the TypeScript
// client does, whatever happens to it in between. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Checkpoint } from "../tui/checkpoint.ts";
import { pick, random, several } from "./native-random.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-checkpoint.ts NATIVE_CLIENT");
}
// Neither client has them there.
if (process.platform === "win32") {
  process.exit(0);
}
type Op = { do: string; path: string; text: string; mode: number };
const texts = [
  "",
  "a\n",
  "a\nb\nc\n",
  "a\nb  b\nc\n",
  "x\na\nb\nc\nz",
  '\ttab "quote" back\\slash\n',
  "é 你 😀 e\u0301\n",
  "win\r\nlines\r\n",
  "bare\rreturn",
  "\u001b[31mred",
  "right\u202eleft",
  "line\u2028end",
  "nul\0",
  "\ufeffmark\n",
  "long\n".repeat(13_200),
];
const line = () => several(["a", "b", " ", "\t", "é", "\\", '"', "~", "😀"], 6);
const text = () =>
  random(2)
    ? pick(texts)
    : Array.from({ length: random(8) }, line).join(pick(["\n", "\r\n"]));
const names = ["file.txt", "sub/deep file.ts", "other"];
const paths = [
  "../file.txt",
  "/etc/hosts",
  ".hidden",
  "sub",
  "sub/../file.txt",
  // Through a folder that is a link.
  "alias/deep file.ts",
  "missing",
  // The same file on a disk that does not mind.
  "File.txt",
  "SUB/deep file.ts",
  "",
  "file.txt ",
  "é",
];
function op(): Op {
  const kind = pick([
    ..."checkpoint checkpoint diff diff diff undo undo undo discard".split(" "),
    ..."write write replace remove link chmod".split(" "),
  ]);
  const command = ["checkpoint", "diff", "undo", "discard"].includes(kind);
  const argument =
    kind === "checkpoint"
      ? pick([...names, ...names, ...paths])
      : kind === "undo"
        ? pick(["CODE", "CODE", "CODE", "", "0123456789ab"])
        : "";
  return {
    do: kind,
    path: command ? "" : pick([...names.slice(0, 2), "file.txt"]),
    text: command ? argument : kind === "link" ? "other" : text(),
    mode: [0o644, 0o600, 0o755, 0o444, 0o4755][random(5)] ?? 0o644,
  };
}
/** The usual way, sometimes with something in between. */
function usual(): Array<Op> {
  const path = pick(names.slice(0, 2));
  const step = (kind: string, words = ""): Op => ({
    do: kind,
    path: ["write", "replace", "chmod"].includes(kind) ? path : "",
    text: words,
    mode: 0o755,
  });
  return [
    step("checkpoint", path),
    step(pick(["write", "write", "replace"]), text()),
    ...(random(3) ? [] : [step("chmod")]),
    step("diff"),
    ...(random(3) ? [] : [op()]),
    step("undo", "CODE"),
  ];
}
function prepare(root: string) {
  mkdirSync(join(root, "sub"), { recursive: true });
  symlinkSync("sub", join(root, "alias"));
  for (const name of names) {
    writeFileSync(join(root, name), "a\nb\nc\n");
    chmodSync(join(root, name), 0o644);
  }
}
const change: Record<string, (path: string, op: Op, root: string) => void> = {
  write: (path, { text }) => {
    assert.ok(existsSync(path));
    writeFileSync(path, text);
  },
  replace: (path, { text }) => {
    assert.ok(lstatSync(path).isFile());
    writeFileSync(`${path}.new`, text);
    chmodSync(`${path}.new`, 0o644);
    renameSync(`${path}.new`, path);
  },
  remove: (path) => {
    rmSync(path);
  },
  link: (path, { text }, root) => {
    symlinkSync(join(root, text), path);
  },
  chmod: (path, { mode }) => {
    chmodSync(path, mode);
  },
};
const ours =
  /^(?:Expected|Only stable|Use |No checkpoint|Missing or|File changed|Conflict)/u;
/** Names that are made up anew each time, and the words of the system. */
const settled = (said: string, root: string) =>
  said
    .replaceAll(root, "ROOT")
    .replaceAll(/\b[0-9a-f]{12}\b/gu, "CODE")
    .replace(/^! Cannot .*$/u, "! system");
function play(root: string, ops: Array<Op>) {
  const checkpoint = new Checkpoint(root);
  const out: Array<string> = [];
  let code = "";
  for (const op of ops) {
    const act = change[op.do];
    try {
      if (act) {
        act(join(root, op.path), op, root);
        continue;
      }
      const argument = op.text === "CODE" ? code : op.text;
      const said = checkpoint.command(`/${op.do}`, argument);
      code = /\/undo ([0-9a-f]{12})$/u.exec(said)?.[1] ?? code;
      out.push(said);
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      out.push(act ? "failed" : ours.test(why) ? `! ${why}` : "! system");
    }
  }
  return out;
}
/** Every file with its mode and content, backups too. */
function tree(root: string) {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((name) => {
      const path = join(root, name);
      const info = lstatSync(path);
      const mode = (info.mode & 0o7777).toString(8);
      return info.isFile()
        ? `${settled(name, root)} ${mode} ${readFileSync(path, "utf8")}`
        : settled(name, root);
    })
    .toSorted();
}
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-checkpoint-")));
try {
  const games = Array.from({ length: 1200 }, (_, i) => {
    const some = Array.from({ length: 4 + random(14) }, op);
    const ops =
      i % 2 ? some : [...some.slice(0, random(3)), ...usual(), ...some];
    const [mine, theirs] = [join(home, `t${i}`), join(home, `n${i}`)];
    for (const root of [mine, theirs]) {
      prepare(root);
    }
    return { ops, mine, theirs, expected: play(mine, ops) };
  });
  const answers = execFileSync(client, ["--check-lists"], {
    input: games
      .map(({ ops, theirs }) =>
        JSON.stringify({
          ask: "checkpoint",
          root: theirs,
          ops: ops.map((x) => JSON.stringify(x)),
        }),
      )
      .join("\n"),
    maxBuffer: 2 ** 28,
  })
    .toString()
    .trimEnd()
    .split("\n");
  let restored = 0;
  for (const [i, { ops, mine, theirs, expected }] of games.entries()) {
    const answer: unknown = JSON.parse(answers[i] ?? "");
    assert.ok(Array.isArray(answer));
    const told = JSON.stringify(ops).slice(0, 3000);
    assert.deepEqual(
      answer.map((said) => settled(String(said), theirs)),
      expected.map((said) => settled(said, mine)),
      told,
    );
    assert.deepEqual(tree(theirs), tree(mine), told);
    restored += expected.filter((said) => said.startsWith("Restored")).length;
  }
  assert.ok(restored > 100, `Only ${restored} restored`);
  console.log(
    `Checkpoints: ${games.length} games alike in both clients, ${restored} files restored.`,
  );
} finally {
  rmSync(home, { recursive: true, force: true });
}
