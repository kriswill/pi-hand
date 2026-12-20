import { required } from "./required.ts";
import { expect, test } from "bun:test";
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  linkSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Checkpoint } from "../tui/checkpoint.ts";
test("checkpoint starts from dirty bytes, binds the review and retains displaced content", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "checkpoint-")));
  try {
    const file = join(root, "work space.txt");
    const w = new Checkpoint(root);
    writeFileSync(file, "dirty\n");
    symlinkSync(file, join(root, "link"));
    for (const p of ["../file", "link", ".git/config", file]) {
      expect(() => w.command("/checkpoint", p)).toThrow();
    }
    w.command("/checkpoint", "work space.txt");
    writeFileSync(file, "later\n");
    const code = required(w.command("/diff", "").split(" ").at(-1));
    writeFileSync(file, "different\n");
    expect(() => w.command("/undo", code)).toThrow(/stale/);
    expect(readFileSync(file, "utf8")).toBe("different\n");
    const review = w.command("/diff", "");
    expect(review).toContain('- "dirty"\n+ "different"');
    const note = w.command("/undo", required(review.split(" ").at(-1)));
    expect(readFileSync(file, "utf8")).toBe("dirty\n");
    expect(readFileSync(required(note.split("version: ")[1]), "utf8")).toBe(
      "different\n",
    );
    expect(w.active).toBe(false);
    linkSync(file, join(root, "hard"));
    expect(() => w.command("/checkpoint", "work space.txt")).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("diff distinguishes repeated spaces at a terminal wrap", async () => {
  const { Conversation } = await import("../tui/view.ts");
  const { stripTerminalSequences } = await import("@earendil-works/pi-tui");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "checkpoint-")));
  try {
    const w = new Checkpoint(root),
      file = join(root, "a");
    writeFileSync(file, "12345678901234567890123 xyz");
    w.command("/checkpoint", "a");
    writeFileSync(file, "12345678901234567890123    xyz");
    const chat = new Conversation(() => {});
    chat.note(w.command("/diff", ""));
    const shown = chat
      .render(32)
      .map(stripTerminalSequences)
      .map((s) => s.trim())
      .join("");
    expect(shown).toContain(String.raw`12345678901234567890123\u0020xyz`);
    expect(shown).toContain(
      "12345678901234567890123" + String.raw`\u0020`.repeat(4) + "xyz",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a trusted foreign Pi runtime cannot enable recovery in the launch directory", () => {
  const w = new Checkpoint(process.cwd());
  expect(w.allows({ id: "a", cwd: tmpdir() }, "a")).toBe(false);
  expect(w.allows({ id: "a", cwd: process.cwd() }, "b")).toBe(false);
  expect(w.allows(undefined, "a")).toBe(false);
  expect(w.allows({ id: "a", cwd: process.cwd() }, "a")).toBe(true);
});
