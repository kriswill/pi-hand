// blootty, our own terminal, drives the new client on real Pi. Run by
// scripts/blood-build.ts, which builds both.
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blootty as open, terminals } from "../dev/blootty.ts";
import { browser, readFrame } from "../dev/frame.ts";
import type { JsonObject } from "../src/values.ts";
import { removeFolder } from "./wasm-terminal.ts";

// Its console, between a program and its terminal, drops pictures.
const windows = process.platform === "win32";
const [client] = process.argv.slice(2);
const blootty = process.env.BLOOTTY;
if (!client || !blootty) {
  throw Error("usage: BLOOTTY=blootty wasm-blootty.ts CLIENT");
}
function terminal(program: string) {
  const { ask, end } = open([program]);
  return {
    ask,
    end,
    must: async (request: JsonObject) => {
      const got = await ask(request);
      assert.equal(got.error, undefined, JSON.stringify(got));
      return got;
    },
  };
}
function lines(screen: JsonObject) {
  assert.ok(Array.isArray(screen.lines));
  return screen.lines.map(String);
}

/** What the model does with `pi-hand:tty` in development. */
async function model(root: string) {
  const { run, stop } = terminals(root);
  const ask = async (request: JsonObject) =>
    (await run(JSON.stringify(request))).text;
  await assert.rejects(ask({ do: "screen" }), /Start with pi-hand:tty/u);
  const script = "echo in $PWD; read word; echo got $word; exit 3";
  const start = { do: "start", command: ["sh", "-c", script], cols: 100 };
  const first = await ask(start);
  assert.ok(first.includes(`in ${realpathSync(root)}`), first);
  assert.match(first, /\[100×24 · cursor \[0,1\] · running\]$/u);
  await assert.rejects(
    ask({ do: "wait", text: "never", timeout: 50 }),
    /in \//u,
  );
  await assert.rejects(ask({ do: "keys", keys: ["no key"] }), /Unknown key/u);
  if (browser()) {
    const { text, image } = await run('{"do":"photo"}');
    assert.equal(text, "Photo · 100×24");
    const png = Buffer.from(image?.data ?? "", "base64");
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [2000, 960]);
  }
  assert.match(await ask({ do: "type", text: "a word\n" }), /got a word/u);
  assert.match(await ask({ do: "leave" }), /ended: 3\]$/u);
  // Another start replaces it, and cancelling ends the program.
  const controller = new AbortController();
  await ask({ do: "start", command: ["sh", "-c", "echo ready; sleep 60"] });
  setTimeout(() => {
    controller.abort();
  }, 200);
  const waits = JSON.stringify({ do: "wait", text: "never" });
  await assert.rejects(run(waits, controller.signal), /abort/iu);
  await assert.rejects(ask({ do: "screen" }), /Start with pi-hand:tty/u);
  await stop();
}

const demo = (reply: string) => [
  process.execPath,
  join(import.meta.dir, "../dev/wasm-demo.ts"),
  client,
  reply,
];
/** Ready, in a window of 60 columns: beside the meter there is no room for the hint. */
const narrow = "─ 0%";
/** Terminals disagree about the width of these. The frame around them stays straight. */
async function wide(program: string, work: string) {
  const words = [
    "ﾊﾞﾅﾅ ｶﾞｷﾞ ﾊﾟﾝ",
    "バナナ",
    "⚠️ ❤️ ✔️",
    "☝🏽 ✌🏽 👍🏽",
    "⌚︎ ☎︎",
  ].concat(["👨‍👩‍👧‍👦 👩‍💻 🏳️‍🌈", "🇯🇵 1️⃣", "plain"]);
  const reply = join(work, "wide.md");
  const rows = words.map((word, i) => `| row${i} | ${word} | end |`);
  writeFileSync(reply, ["| a | b | c |", "|---|---|---|", ...rows].join("\n"));
  const { must, end } = terminal(program);
  await must({ do: "start", command: demo(reply), cols: 60, rows: 40 });
  await must({ do: "wait", text: narrow });
  await must({ do: "type", text: "ﾊﾞ ☝🏽 go" });
  await must({ do: "wait", text: "☝🏽" });
  await must({ do: "keys", keys: ["Enter"] });
  await must({ do: "wait", text: "Worked for" });
  await must({ do: "rest" });
  const { cells } = readFrame(await must({ do: "frame" }));
  const edges = cells
    .map((row) => row.flatMap((run) => run.texts))
    .filter((row) => row.join("").includes(" row"))
    .map((row) => row.flatMap((text, i) => (text === "│" ? [i] : [])).join());
  assert.equal(edges.length, words.length);
  assert.deepEqual([...new Set(edges)], edges.slice(0, 1));
  await end();
}

/** A paste with a pause longer than Blood waits, and one whose end never comes. */
async function pasting(program: string, work: string) {
  const reply = join(work, "short.md");
  writeFileSync(reply, "Sent");
  const { must, end } = terminal(program);
  await must({ do: "start", command: demo(reply), cols: 60, rows: 20 });
  await must({ do: "wait", text: narrow });
  await must({ do: "raw", text: "\u001b[200~first\rsec" });
  await must({ do: "wait", text: "Pasting…" });
  await Bun.sleep(5500);
  await must({ do: "raw", text: "ond\r!echo no\r" });
  await must({ do: "raw", text: "third\u001b[201~" });
  const all = lines(await must({ do: "wait", text: "third" })).join("\n");
  assert.match(all, /first\n +second\n +!echo no\n +third/u);
  assert.doesNotMatch(all, /Thinking|Worked for/u);
  await must({ do: "keys", keys: ["ctrl+c"] });
  await must({ do: "raw", text: "\u001b[200~half" });
  await must({ do: "wait", text: "Pasting…" });
  await must({ do: "keys", keys: ["Escape"] });
  await must({ do: "type", text: " more" });
  await must({ do: "wait", text: "half more" });
  // Its end after all.
  await must({ do: "raw", text: "\u001b[201~" });
  // Where Escape is one byte, the second one brings the first. The mouse keeps nothing open.
  await must({ do: "raw", text: "\u001b[200~lost" });
  await must({ do: "wait", text: "Pasting…" });
  await must({ do: "raw", text: "\u001b[<35;10;5M" });
  await must({ do: "raw", text: "\u001b" });
  await must({ do: "raw", text: "\u001b" });
  await must({ do: "wait", text: "lost" });
  await must({ do: "raw", text: "h" });
  await must({ do: "raw", text: "i" });
  await must({ do: "wait", text: "losthi" });
  await must({ do: "keys", keys: ["Enter"] });
  await must({ do: "wait", text: "Worked for" });
  await end();
}

const work = mkdtempSync(join(tmpdir(), "hand-blootty-"));
try {
  const reply = join(work, "reply.md");
  const formula = String.raw`\frac{a}{b}`;
  const source = `A formula:\n\n$$${formula}$$\n\nThe end\n`;
  writeFileSync(reply, source);
  const { ask, must, end } = terminal(blootty);
  await must({
    do: "start",
    command: demo(reply),
    cols: 80,
    rows: 30,
  });
  await must({ do: "wait", text: "? for shortcuts" });
  await must({ do: "type", text: "Explain ü你" });
  await must({ do: "wait", text: "Explain ü你" });
  await must({ do: "keys", keys: ["Enter"] });
  await must({ do: "wait", text: "Worked for" });
  // So the client leaves formulas as text there.
  const button = windows ? "md ⧉" : "copy ⧉";
  await must({ do: "wait", text: button });
  const shown = lines(await must({ do: "rest" }));
  const { pictures } = await must({ do: "pictures" });
  assert.ok(Array.isArray(pictures) && pictures.length === (windows ? 0 : 1));
  const frame = readFrame(await must({ do: "frame" }));
  assert.equal(frame.cells.length, 30);
  assert.deepEqual(
    frame.cells.map((row) =>
      row
        .flatMap((run) => run.texts)
        .join("")
        .trimEnd(),
    ),
    shown,
  );
  if (!windows) {
    const [picture] = frame.pictures;
    const file = Buffer.from(frame.files.get(picture?.id ?? 0) ?? "", "base64");
    assert.deepEqual(picture?.file, [
      file.readUInt32BE(16),
      file.readUInt32BE(20),
    ]);
  }
  const row = shown.findIndex((line) => line.includes(button));
  const col = (shown[row] ?? "").indexOf(button);
  await must({ do: "mouse", col, row });
  if (windows) {
    assert.ok(shown.some((line) => /^ (?:│|├─) +a$/u.test(line)));
  } else {
    await must({ do: "wait", text: "Copy formula as" });
    const menu = lines(await must({ do: "rest" }));
    const first = menu.findIndex((line) => line.includes("the source"));
    await must({ do: "mouse", col: 6, row: first });
  }
  await must({ do: "wait", text: windows ? "Sent markdown" : "Sent LaTeX" });
  assert.deepEqual(await must({ do: "copied" }), {
    copied: [
      {
        to: "clipboard",
        type: "text/plain",
        // As GitHub reads it.
        text: windows
          ? source.replaceAll("$$", (_, at) =>
              at < 20 ? "```math\n" : "\n```",
            )
          : formula,
      },
    ],
    bells: 0,
  });
  await must({ do: "resize", cols: 50, rows: 16 });
  const small = await must({ do: "rest" });
  assert.equal(lines(small).length, 16);
  assert.equal(
    (await ask({ do: "keys", keys: ["no key"] })).error,
    "Unknown key: no key",
  );
  assert.match(
    String((await ask({ do: "wait", text: "never", timeout: 50 })).error),
    /never/u,
  );
  // Ctrl+C only copies on Windows.
  await must(
    windows
      ? { do: "type", text: "/quit\r" }
      : { do: "keys", keys: ["ctrl+c"] },
  );
  assert.equal((await must({ do: "leave" })).ended, 0);
  assert.equal(await end(), 0);
  // `pi-hand:tty` is not there on Windows, nor is sh.
  // The old console there has widths of its own.
  if (!windows) {
    await Promise.all([wide(blootty, work), pasting(blootty, work)]);
    await model(work);
  }
  console.log(
    "Blootty: keys, mouse, pictures, copying, pasting and sizes passed.",
  );
} finally {
  await removeFolder(work);
}
