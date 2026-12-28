import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileList } from "../tui/at-list.ts";
import { sorted } from "../tui/at-files.ts";
import {
  altEnter,
  ctrlQ,
  enter,
  esc,
  host,
  idle,
  prompts,
  up,
} from "./keyboard-fixture.ts";
import { required } from "./required.ts";

const down = "\u001b[B",
  tab = "\t",
  del = "\u007f";
const names = [
  "README.md",
  "my notes/",
  "my notes/row 9.md",
  "src/",
  "src/pump.ts",
  "src/valves/",
  "src/valves/valve-a.ts",
];
let open: ReturnType<typeof host> | undefined;
afterEach(() => {
  setSystemTime();
  open?.[Symbol.dispose]();
});

// The real client, with a list of files that answers when the test says so.
async function start(paths = names, windows = false, nested = [""]) {
  const h = host(windows);
  open = h;
  const answers: Array<(paths: Array<string>) => void> = [];
  const { editor, menu } = h.client;
  const list = () => {
    const { promise, resolve } = Promise.withResolvers<{
      paths: Array<string>;
      nested: Array<string>;
    }>();
    answers.push((list) =>
      resolve({ paths: sorted(list), nested: nested.filter(Boolean) }),
    );
    return promise;
  };
  menu.files = new FileList(h.client, list, windows);
  const type = (text: string) => h.key(...Array.from(text));
  const answer = async (list = paths) => {
    required(answers.shift())(list);
    await Bun.sleep(0);
  };
  return { ...h, h, answers, answer, type, text: () => editor.getText() };
}
const sent = (h: ReturnType<typeof host>) => JSON.stringify(prompts(h));

test("@ lists files as the / menu does, and Enter takes one without sending", async () => {
  const t = await start();
  t.type("look at @");
  expect(t.screen()).not.toContain("❯");
  await t.answer();
  expect(t.screen()).toMatch(
    / ❯ src\/ {20}folder\n {3}README\.md\n {3}my notes\/ {15}folder\n/u,
  );
  t.type("VALVE");
  expect(t.screen()).toMatch(/ ❯ src\/valves\/ +folder\n {3}src\/valves\/v/u);
  t.key(down, enter);
  expect(t.text()).toBe("look at src/valves/valve-a.ts ");
  expect(prompts(t.h)).toEqual([]);
  t.type("now");
  t.key(enter);
  expect(sent(t.h)).toContain("look at src/valves/valve-a.ts now");
});

test("a folder goes in with / and shows what is in it, without its @", async () => {
  const t = await start();
  t.type("@sr");
  await t.answer();
  t.key(tab);
  expect(t.text()).toBe("src/");
  expect(t.screen()).toContain(" ❯ src/pump.ts");
  t.type("val");
  expect(t.screen()).toContain(" ❯ src/valves/ ");
  t.key(tab, enter);
  expect(t.text()).toBe("src/valves/valve-a.ts ");
  expect(t.answers).toHaveLength(0);
});

test("spaces get quotes, also inside a folder and in the middle of a prompt", async () => {
  const t = await start();
  t.type("read  now");
  t.key(...new Array<string>(4).fill("\u001b[D"));
  t.type("@note");
  await t.answer();
  t.key(tab);
  expect(t.text()).toBe('read "my notes/" now');
  t.key(enter);
  expect(t.text()).toBe('read "my notes/row 9.md"  now');
});

test("the list closes without a match, comes back, and Esc keeps the text", async () => {
  const t = await start();
  t.type("@pump");
  await t.answer();
  expect(t.screen()).toContain(" ❯ src/pump.ts");
  t.type("x");
  expect(t.client.menu.active).toBe(false);
  t.key(del);
  expect(t.screen()).toContain(" ❯ src/pump.ts");
  t.key(esc);
  expect([t.text(), t.client.menu.active]).toEqual(["@pump", false]);
  expect(JSON.stringify(t.sent)).not.toContain("abort");
  t.type(" a@b");
  expect(t.client.menu.active).toBe(false);
});

test("a late answer is matched with the newest text and never reopens the list", async () => {
  const t = await start();
  t.type("@s");
  t.type("rc/p");
  await t.answer();
  expect(t.screen()).toContain(" ❯ src/pump.ts");
  // A new @ uses the last list until the new one is there.
  t.type(" @pu");
  expect(t.screen()).toContain(" ❯ src/pump.ts");
  await t.answer(["pumps.md", ...names]);
  expect(t.screen()).toContain(" ❯ pumps.md");
  expect(t.answers).toHaveLength(0);
  t.type(" @pu");
  t.key(esc);
  await t.answer();
  expect(t.client.menu.active).toBe(false);
  t.type(" gone");
  t.type(" @REA");
  t.editor.setText("");
  await t.answer();
  expect(t.client.menu.active).toBe(false);
});

test("a late answer keeps the row that the user moved to", async () => {
  const t = await start();
  t.type("@");
  await t.answer();
  t.type("x @");
  t.key(down, down);
  await t.answer(["a", ...names]);
  expect(t.screen()).toContain(" ❯ my notes/");
});

test("a click takes the row under the mouse", async () => {
  const t = await start();
  t.type("@");
  await t.answer();
  const rows = t.screen().split("\n");
  const y = rows.findIndex((row) => row.includes("README.md")) + 1;
  t.key(`\u001b[<0;6;${y}M`, `\u001b[<0;6;${y}m`);
  expect(t.text()).toBe("README.md ");
});

test("eight rows, a count, and a long path cut in the middle", async () => {
  const long = `${"orchard/".repeat(15)}harvest-plan.md`;
  const t = await start([
    ...Array.from({ length: 40 }, (_, i) => `file-${i}`),
    long,
  ]);
  t.type("@");
  await t.answer();
  expect(t.screen()).toContain("1 of 30 · ↑↓ for more");
  t.key(up);
  expect(t.screen()).toContain("30 of 30 · ↑↓ for more");
  expect(t.screen().match(/file-\d+$/gmu)).toHaveLength(8);
  t.type("harvest");
  expect(t.screen()).toMatch(/ ❯ orchard\/.*….*\/harvest-plan\.md$/mu);
});

test("Ctrl+Q and Alt+Enter queue the text as typed while the list is open", async () => {
  for (const [windows, key] of [
    [true, ctrlQ],
    [false, altEnter],
  ] as const) {
    const t = await start(names, windows);
    t.type("@src");
    await t.answer();
    expect(t.client.menu.active).toBe(true);
    t.key(key);
    expect(sent(t.h)).toContain('"@src"');
    expect([t.text(), t.client.menu.active]).toEqual(["", false]);
    t[Symbol.dispose]();
  }
});

test("a large paste survives, and undo first takes out the path", async () => {
  const t = await start();
  const pasted = Array.from({ length: 40 }, (_, i) => `row ${i}`).join("\n");
  t.key(`\u001b[200~${pasted}\u001b[201~`);
  t.type(" @READ");
  await t.answer();
  t.key(enter);
  expect(t.editor.getExpandedText()).toBe(`${pasted} README.md `);
  t.key("\u001f");
  expect(t.editor.getExpandedText()).toBe(`${pasted} `);
});

test("history, a picker and a paste do not open the list", async () => {
  const t = await start();
  idle(t.h);
  t.editor.addToHistory("see @src");
  t.key(up);
  expect(t.text()).toBe("see @src");
  t.editor.setText("");
  t.key("\u001b[200~see @src\u001b[201~");
  t.editor.setText("");
  t.client.menu.choose("Pick", [{ name: "a", description: "", group: "" }]);
  t.type("@");
  expect(t.answers).toHaveLength(0);
});

test("after !, only names that every shell reads as text are offered", async () => {
  const evil = ["$(touch ran)", "a;touch ran;b", "a`b`", "a'b", "a“b", "a%b%"];
  for (const [before, after] of [
    ["!cat ", '!cat "a [1]" '],
    ['!echo "see ', '!echo "see "a [1]" '],
    ['!cat "', '!cat "a [1]'],
    ["!cat '", "!cat 'a [1]"],
  ] as const) {
    const t = await start([...evil, "a [1]"]);
    t.type(`${before}@`);
    await t.answer();
    expect(t.screen()).toContain(" ❯ a [1]");
    expect(t.screen()).not.toMatch(/touch|a[`'“%]b/u);
    t.key(enter);
    expect(t.text()).toBe(after);
    t[Symbol.dispose]();
  }
});

test("!cmd: gets backslashes on Windows, also folder by folder", async () => {
  const t = await start(names, true);
  t.type("!cmd: type @val");
  await t.answer();
  t.key(tab);
  expect(t.text()).toBe("!cmd: type src\\valves\\");
  t.key(tab);
  expect(t.text()).toBe(String.raw`!cmd: type src\valves\valve-a.ts `);
  t.editor.setText("");
  t.type("!cat @pump");
  await t.answer();
  t.key(tab);
  expect(t.text()).toBe("!cat src/pump.ts ");
});

test("inside the user's own quotes, a path gets no quotes and no space", async () => {
  for (const quote of ['"', "'"]) {
    const t = await start();
    t.type(`see ${quote}@row`);
    await t.answer();
    t.key(enter);
    expect(t.text()).toBe(`see ${quote}my notes/row 9.md`);
    t[Symbol.dispose]();
  }
});

test("a file taken inside the user's own quote closes the list", async () => {
  const t = await start();
  t.type('see "@sr');
  await t.answer();
  t.key(enter, enter);
  expect(t.text()).toBe('see "src/pump.ts');
  expect(t.client.menu.active).toBe(false);
});

test("a waiting Enter without a match sends the prompt once", async () => {
  const t = await start();
  idle(t.h);
  t.type("Summarize this for @Nadia");
  t.key(enter, "\u001b[13;1:3u", "\u001b[<35;6;5M");
  expect(prompts(t.h)).toEqual([]);
  await t.answer();
  expect(sent(t.h)).toContain("Summarize this for @Nadia");
  expect([prompts(t.h).length, t.text()]).toEqual([1, ""]);
});

test("a waiting Enter is dropped by a key, a new text, Esc, a picker or a dialog", async () => {
  type Started = Awaited<ReturnType<typeof start>>;
  const others: Array<(t: Started) => void> = [
    (t) => t.key("\u001b[D", "\u001b[C"),
    (t) => t.type("p"),
    (t) => t.key(esc),
    (t) => t.editor.insertTextAtCursor("p"),
    (t) => t.client.menu.choose("Pick", []),
    (t) => t.client.ui.setFocus({ render: () => [], invalidate() {} }),
  ];
  for (const other of others) {
    const t = await start();
    idle(t.h);
    t.type("@pum");
    t.key(enter);
    other(t);
    const text = t.text();
    await t.answer();
    expect([prompts(t.h), t.text()]).toEqual([[], text]);
    t[Symbol.dispose]();
  }
});

function click(t: Awaited<ReturnType<typeof start>>) {
  const rows = t.screen().split("\n");
  const y = rows.findIndex((row) => row.includes("alpha.ts")) + 1;
  t.key(`\u001b[<0;6;${y}M`, `\u001b[<0;6;${y}m`);
}
test("a row of the earlier list is not taken before the new one is there", async () => {
  for (const [press, now, text] of [
    [(t) => t.key(tab), ["alp.md"], "now @x alp.md "],
    [(t) => t.key(tab), ["alp.md", "alpha.ts"], "now @x alp.md "],
    [(t) => t.key(down, tab), ["alp.md", "alpine"], "now @x @alp"],
    [click, ["alp.md"], "now @x @alp"],
  ] as Array<[typeof click, Array<string>, string]>) {
    const t = await start(["alp.md", "alpha.ts"]);
    t.type("now @x");
    await t.answer();
    t.type(" @alp");
    setSystemTime(new Date(Date.now() + 1001));
    press(t);
    expect(t.text()).toBe("now @x @alp");
    await t.answer(now);
    expect(t.text()).toBe(text);
    setSystemTime();
    t[Symbol.dispose]();
  }
});

test("Enter does not wait for a folder that the text has left", async () => {
  const t = await start();
  t.type("@");
  await t.answer();
  t.type("/");
  t.key(del);
  t.type("pump");
  t.key(enter);
  expect(t.text()).toBe("src/pump.ts ");
});

for (const [name, now, text] of [
  ["sends nothing when nothing matches now", ["b.md"], "now @x @alp"],
  ["takes no other row", ["alp.md"], "now @x @alp"],
  ["takes its own row", ["alp.md", "alpha.ts"], "now @x alpha.ts "],
] as const) {
  test(`a waiting Enter on a marked row that nobody moved ${name}`, async () => {
    const t = await start(["alpha.ts"]);
    idle(t.h);
    t.type("now @x");
    await t.answer();
    t.type(" @alp");
    expect(t.screen()).toContain(" ❯ alpha.ts");
    t.key(enter);
    await t.answer([...now]);
    expect([prompts(t.h), t.text()]).toEqual([[], text]);
  });
}

test("a folder that differs from another only in case shows its own files", async () => {
  const t = await start(["Docs/", "Docs/b.md", "docs/", "docs/a.md"]);
  t.type("@docs");
  await t.answer();
  t.key(down, enter);
  expect(t.text()).toBe("docs/");
  expect(t.screen()).toContain(" ❯ docs/a.md");
  expect(t.screen()).not.toContain("b.md");
});

test("while files load, Enter sends a prompt whose @ is finished", async () => {
  const t = await start();
  idle(t.h);
  t.type("ask @bob hi");
  t.key(enter);
  expect(sent(t.h)).toContain("ask @bob hi");
});

test("a late answer opens no list at an @ that the cursor only moved to", async () => {
  const t = await start();
  t.type("@pump @sr");
  t.key(...new Array<string>(4).fill("\u001b[D"));
  await t.answer();
  expect(t.client.menu.active).toBe(false);
});

test("Enter and Tab wait at most a second for a list on its way, Esc does not", async () => {
  const t = await start();
  idle(t.h);
  t.type("Try @pump");
  t.key(enter, tab);
  expect([prompts(t.h), t.text()]).toEqual([[], "Try @pump"]);
  await t.answer();
  expect([prompts(t.h), t.text()]).toEqual([[], "Try src/pump.ts "]);

  t.type("@zz");
  setSystemTime(new Date(Date.now() + 1001));
  t.key(enter);
  expect(sent(t.h)).toContain("Try src/pump.ts @zz");
  setSystemTime();
  t[Symbol.dispose]();

  const other = await start();
  idle(other.h);
  other.type("@pump");
  other.key(esc);
  await other.answer();
  expect(other.client.menu.active).toBe(false);
  other.key(enter);
  expect(sent(other.h)).toContain("@pump");
});

test("a folder outside, or a repository inside, shows its contents and holds Enter", async () => {
  const dir = mkdtempSync(join(tmpdir(), "at-list-"));
  try {
    mkdirSync(join(dir, "barn"));
    writeFileSync(join(dir, "barn/gate.ts"), "");
    const t = await start();
    idle(t.h);
    t.type("@");
    await t.answer();
    t.type(`${dir}/ba`);
    t.key(enter);
    expect(prompts(t.h)).toEqual([]);
    await Bun.sleep(50);
    expect(t.text()).toBe(`"${dir}/barn/"`);
    expect(t.screen()).toContain("/barn/gate.ts");
    t.key(enter);
    expect(t.text()).toContain(`${dir}/barn/gate.ts`);
    t[Symbol.dispose]();

    const nested = await start(["tui/", "x"], false, ["tui/"]);
    nested.type("@tui/at-l");
    await nested.answer();
    await Bun.sleep(50);
    expect(nested.screen()).toContain(" ❯ tui/at-list.ts");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Backspace into an earlier folder shows its contents, but not in a returned draft", async () => {
  const t = await start();
  t.type("@sr");
  await t.answer();
  t.key(tab, tab);
  t.type("val");
  t.key(tab);
  expect(t.text()).toBe("src/pump.ts val");
  t.editor.setText("");
  t.type("@valv");
  await t.answer();
  t.key(tab);
  expect(t.text()).toBe("src/valves/");
  t.key(...new Array<string>(7).fill(del));
  expect(t.text()).toBe("src/");
  expect(t.screen()).toContain(" ❯ src/pump.ts");
  t.editor.setText("");
  t.editor.putBack("src/");
  t.type("v");
  expect([t.text(), t.client.menu.active]).toEqual(["src/v", false]);
});

test("Esc, then typing on, lists the files again", async () => {
  const t = await start();
  t.type("@pu");
  await t.answer();
  t.key(esc);
  t.type("m");
  await t.answer(["README.md", "pumice"]);
  expect(t.screen()).toContain(" ❯ pumice");
  expect(t.screen()).not.toContain("src/pump.ts");
});

test("a click in a scrolled list takes the row under the mouse", async () => {
  const t = await start(Array.from({ length: 30 }, (_, i) => `file-${i + 10}`));
  t.type("@");
  await t.answer();
  t.key(...new Array<string>(12).fill(down));
  const rows = t.screen().split("\n");
  const y = rows.findIndex((row) => row.includes("file-20")) + 1;
  expect(y).toBeGreaterThan(0);
  t.key(`\u001b[<0;6;${y}M`, `\u001b[<0;6;${y}m`);
  expect(t.text()).toBe("file-20 ");
});

test("the isolated guest never lists files", () => {
  open = host(false, "Alt+Enter", () => true);
  expect(open.client.menu.files).toBeUndefined();
  expect(open.editor.onInput).toBeUndefined();
});
