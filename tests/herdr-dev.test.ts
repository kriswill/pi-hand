// `bun start setup herdr`, the entry for development, as the app and a developer start it:
// from a folder outside of the checkout. The other checkouts are copies in temporary homes.
import { expect, test } from "bun:test";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { field, isRecord, objectJSON } from "../src/values.ts";
import { addEntry, development } from "../tui/herdr-programs.ts";
import {
  app,
  file,
  home,
  image,
  picture,
  read,
  root,
  run,
  setup,
  unix,
  untouched,
  user,
} from "./herdr-fixture.ts";
import type { Run, Tree } from "./herdr-fixture.ts";

/** As a developer types it, from any folder. */
const from = (checkout: string) => [
  process.execPath,
  `--cwd=${checkout}`,
  "start",
];
const dev = (t: Tree, checkout = root, more: Run = { answer: "yes\r" }) =>
  setup(t, { start: from(checkout), ...more });
/** Another checkout of this code, with the same dependencies. */
function copied(t: Tree, name: string) {
  const to = t.dir(name);
  for (const part of ["start.ts", "package.json", "src", "tui", "media"]) {
    cpSync(join(root, part), join(to, part), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(to, "node_modules"));
  return to;
}
const launch = ["--no-env-file", "--config=/dev/null", "./start.ts"];
const entry = (folder: string) => ({
  name: "pi-hand dev",
  icon: "my-icons/pi-hand.png",
  tint: false,
  run: ["bun", `--cwd=${folder}`, ...launch],
});
const list = (programs: object) => `${JSON.stringify({ programs }, null, 2)}\n`;
const parsed = (t: Tree) => objectJSON(read(t));
/** An object in parsed JSON. */
function inner(value: unknown, key: string): object {
  const item = field(value, key);
  if (!isRecord(item)) {
    throw Error(`${key} is not an object`);
  }
  return item;
}

unix("bun start adds an entry of its own, which starts this checkout", () =>
  home(undefined, async (t) => {
    const { code, text, asked } = await dev(t);
    expect([code, asked]).toEqual([0, 1]);
    expect(text).toContain("This puts pi-hand dev into the + menu");
    expect(text).toContain("Done. pi-hand dev is in the + menu");
    expect(parsed(t)).toEqual({ programs: { "pi-hand-dev": entry(root) } });
    expect(readFileSync(t.at(picture)).equals(image)).toBe(true);
    const made = read(t);
    const again = await dev(t);
    expect([again.code, again.asked]).toEqual([0, 0]);
    expect(again.text).toContain(`and starts ${root}. Nothing was changed.`);
    expect(read(t)).toBe(made);
  }),
);
unix("the installed command and the one for development keep apart", () =>
  home(undefined, async (t) => {
    expect((await setup(t)).code).toBe(0);
    const before = inner(parsed(t), "programs");
    // The picture belongs to the entry that is there.
    t.write(picture, "mine");
    const { code, text } = await dev(t);
    expect(code).toBe(0);
    expect(text).not.toContain("Copy the icon");
    expect(read(t, picture)).toBe("mine");
    expect(parsed(t)).toEqual({
      programs: { ...before, "pi-hand-dev": entry(root) },
    });
    const both = read(t);
    expect(await setup(t)).toMatchObject({ code: 0, asked: 0 });
    expect(read(t)).toBe(both);
  }),
);
unix("another worktree changes the folder only, after a question", () =>
  home(undefined, async (t) => {
    const other = copied(t, `wt/it's a "new" one`);
    const mine = {
      ...entry(root),
      name: "Mine",
      icon: "a.svg",
      match: ["x"],
    };
    const before = list({ "pi-hand-dev": mine, z: { run: ["z"] } });
    t.write(file, before);
    const no = await dev(t, other, { answer: "\r" });
    expect([no.code, no.asked]).toEqual([0, 1]);
    untouched(t, before);
    const { code, text, asked } = await dev(t, other);
    expect([code, asked]).toEqual([0, 1]);
    expect(text).toContain(`from ${root}\n`);
    expect(text).toContain(`to   ${other}\n`);
    expect(read(t)).toBe(
      before.replace(JSON.stringify(`--cwd=${root}`), () =>
        JSON.stringify(`--cwd=${other}`),
      ),
    );
    expect(readdirSync(t.at(app))).toEqual(["programs.json"]);
    // What the app starts now is the code in that folder.
    const manifest = readFileSync(join(other, "package.json"), "utf8");
    writeFileSync(
      join(other, "package.json"),
      JSON.stringify({ ...objectJSON(manifest), version: "0.0.1-other" }),
    );
    const now = inner(inner(parsed(t), "programs"), "pi-hand-dev");
    const start = Object.values(field(now, "run") ?? {}).map(String);
    expect((await run(t, ["version"], { start })).text).toBe(
      "pi-hand 0.0.1-other\n",
    );
    expect(await dev(t, other)).toMatchObject({ code: 0, asked: 0 });
    expect((await dev(t)).code).toBe(0);
    expect(read(t)).toBe(before);
  }),
);
unix("where a worktree was, the entry runs nothing of a folder above", () =>
  home(undefined, async (t) => {
    const gone = copied(t, "above/gone");
    expect((await dev(t, gone)).code).toBe(0);
    renameSync(gone, t.at("removed"));
    t.dir("above/gone");
    t.write("above/package.json", '{"scripts":{"start":"echo FOREIGN"}}');
    t.write("above/start.ts", 'console.log("FOREIGN")');
    const now = inner(inner(parsed(t), "programs"), "pi-hand-dev");
    const start = Object.values(field(now, "run") ?? {}).map(String);
    const { code, text } = await run(t, [], { start });
    expect(text).not.toContain("FOREIGN");
    expect(text).toContain("start.ts");
    expect(code).toBe(1);
  }),
);
unix("a field that the user removed stays away", () => {
  const { run: start } = entry("/old");
  return home(list({ "pi-hand-dev": { run: start } }), async (t) => {
    expect((await dev(t)).code).toBe(0);
    expect(parsed(t)).toEqual({
      programs: { "pi-hand-dev": { run: entry(root).run } },
    });
    expect(existsSync(t.at(picture))).toBe(false);
  });
});
unix("a run of another form is the user's, and stays", async () => {
  for (const other of [
    ["bun", "--cwd=/old", ...launch, "--demo"],
    ["bun", "--cwd=old", ...launch],
    ["/opt/bun", "--cwd=/old", ...launch],
    ["bun", "--cwd=/old", "start"],
    "bun start",
    null,
  ]) {
    const text = list({ "pi-hand-dev": { ...entry("/old"), run: other } });
    await home(text, async (t) => {
      const result = await dev(t);
      expect([result.code, result.asked]).toEqual([1, 0]);
      expect(result.text).toContain("so it stays as it is");
      expect(result.text).toContain(
        `put this in place of "run" in your own entry "pi-hand-dev" in ${t.at(file)}:\n\n  "run": ${JSON.stringify(entry(root).run)}\n`,
      );
      untouched(t, text);
    });
  }
});
user("a read-only file and a link behave as for pi-hand", () =>
  home(undefined, async (t) => {
    const before = list({ "pi-hand-dev": entry("/old") });
    t.write("dotfiles/herdr.json", before, 0o444);
    symlinkSync(t.at("dotfiles/herdr.json"), t.at(file));
    t.write(picture, "mine");
    const refused = await dev(t);
    expect([refused.code, refused.asked]).toEqual([1, 0]);
    expect(refused.text).toContain("cannot be changed (EACCES)");
    expect(refused.text).toContain(`"run": ${JSON.stringify(entry(root).run)}`);
    expect(read(t)).toBe(before);
    chmodSync(t.at("dotfiles/herdr.json"), 0o644);
    expect((await dev(t)).code).toBe(0);
    expect(lstatSync(t.at(file)).isSymbolicLink()).toBe(true);
    expect(read(t, "dotfiles/herdr.json")).toBe(
      before.replace("--cwd=/old", () => `--cwd=${root}`),
    );
  }),
);
user("a failure after yes leaves the old folder in the entry", () =>
  home(undefined, async (t) => {
    const before = list({ "pi-hand-dev": entry("/old") });
    t.write("dotfiles/herdr.json", before);
    symlinkSync(t.at("dotfiles/herdr.json"), t.at(file));
    const { code, text, asked } = await dev(t, root, {
      answer: "yes\r",
      during: () => chmodSync(t.at("dotfiles"), 0o555),
    });
    chmodSync(t.at("dotfiles"), 0o755);
    expect([code, asked]).toEqual([1, 1]);
    expect(text).toContain("Nothing was changed.");
    untouched(t, before);
    expect(readdirSync(t.at("dotfiles"))).toEqual(["herdr.json"]);
  }),
);
unix("by hand, the icon comes from the checkout", () =>
  home('{"programs":{}}', async (t) => {
    const env = { HERDR_APP_HOME: t.dir("else") };
    const { code, text } = await dev(t, root, { env });
    expect(code).toBe(1);
    expect(text).toContain(`cp '${root}/media/pi-hand-icon-256.png' '`);
    expect(text).not.toContain("pi-hand icon)");
    expect(readdirSync(t.at("else"))).toEqual([]);
    untouched(t, '{"programs":{}}');
  }),
);
unix('without "programs", the steps by hand show all of it', () =>
  home("{}", async (t) => {
    for (const [start, key] of [
      [[join(root, "pi-hand")], "pi-hand"],
      [from(root), "pi-hand-dev"],
    ] as const) {
      const { code, text } = await setup(t, { start: [...start] });
      expect(code).toBe(1);
      const where = `add this to the object in ${t.at(file)}:\n\n`;
      const [, after = ""] = text.split(where);
      const [shown = ""] = after.split("\n\ncopy the icon");
      const all = objectJSON(`{${shown}}`);
      expect(Object.keys(all)).toEqual(["programs"]);
      expect(Object.keys(inner(all, "programs"))).toEqual([key]);
      // What it writes itself is the same.
      const program = key === "pi-hand" ? undefined : development(root);
      expect(all).toEqual(objectJSON(addEntry("{}", program).text));
    }
    untouched(t, "{}");
  }),
);
unix("bun start refuses dependencies that package.json no longer pins", () =>
  home("{}", async (t) => {
    const copy = copied(t, "pulled");
    const text = readFileSync(join(root, "package.json"), "utf8");
    const pins = objectJSON(text);
    for (const [group, name, version] of [
      ["dependencies", "smol-toml", "99.0.0"],
      ["devDependencies", "typebox", "99.0.0"],
      ["devDependencies", "not-there", "1.0.0"],
    ] as const) {
      const now = { ...inner(pins, group), [name]: version };
      t.write("pulled/package.json", JSON.stringify({ ...pins, [group]: now }));
      for (const args of [["setup", "herdr"], ["version"], []]) {
        const result = await run(t, args, { start: from(copy) });
        expect([args, result.code, result.text]).toEqual([
          args,
          1,
          `Update checkout dependencies first: bun install --frozen-lockfile --ignore-scripts\npackage.json needs ${name} ${version}.\n`,
        ]);
      }
    }
    untouched(t, "{}");
    // The restart of a session that is open.
    const reload = { start: from(copy), env: { PI_HAND_RELOAD_ID: "id" } };
    expect((await run(t, ["version"], reload)).code).toBe(0);
    t.write("pulled/package.json", text);
    expect((await run(t, ["version"], { start: from(copy) })).code).toBe(0);
  }),
);
unix("what bun start starts has the checkout as PWD", () =>
  home(undefined, async (t) => {
    const copy = copied(t, "a checkout");
    // In place of the client, which hands on its environment in the same way.
    t.write(
      "a checkout/tui/main.ts",
      'Bun.spawnSync(["env"], { env: process.env, stdio: ["ignore", "inherit", "inherit"] });',
    );
    const env = { PWD: t.at() };
    const { text } = await run(t, ["version"], { start: from(copy), env });
    expect(text.split("\n").filter((line) => line.startsWith("PWD="))).toEqual([
      `PWD=${copy}`,
    ]);
  }),
);
test("a path cannot act on the terminal, and only the last entry counts", () => {
  const folder = "/a\u001b[2J\u202e\u{e0001}b";
  const { added, text } = addEntry("{}", development(folder));
  expect(added).not.toMatch(/[^\P{C}\n]/u);
  expect(text).not.toMatch(/\p{C}/u);
  expect(JSON.parse(text)).toEqual({
    programs: { "pi-hand-dev": entry(folder) },
  });
  const last = launch.map((word) => JSON.stringify(word)).join(", ");
  const one = `{"run":["bun", "--cwd=/a \\"\\u0062", ${last}]}`;
  const two = `{"programs":{"pi-hand-dev":${one},"pi-hand-dev":${one}}}`;
  const moved = addEntry(two, development("/$& c"));
  expect(moved.from).toBe('/a "b');
  expect(moved.text).toBe(
    `{"programs":{"pi-hand-dev":${one},"pi-hand-dev":{"run":["bun", "--cwd=/$& c", ${last}]}}}`,
  );
});
