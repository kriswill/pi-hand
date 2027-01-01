// What `pi-hand setup herdr` leaves behind if something goes wrong after yes, and what it says to
// do by hand.
import { expect } from "bun:test";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { entryText } from "../tui/herdr-programs.ts";
import {
  app,
  file,
  home,
  image,
  picture,
  read,
  root,
  setup,
  unix,
  user,
} from "./herdr-fixture.ts";
import type { Run, Tree } from "./herdr-fixture.ts";

const mine = "my own picture ".repeat(4000);
const list = JSON.stringify({ programs: {}, note: "x".repeat(40_000) });
/** Both of the user's files, and nothing else, are there as they were. */
function asBefore(t: Tree, own: boolean) {
  expect(read(t)).toBe(list);
  expect(readdirSync(t.at(app)).toSorted()).toEqual(
    own ? ["my-icons", "programs.json"] : ["programs.json"],
  );
  if (own) {
    expect(read(t, picture)).toBe(mine);
    expect(readdirSync(t.at(app, "my-icons"))).toEqual(["pi-hand.png"]);
  }
}
/** pi-hand with other functions for files. FAIL has the numbers of the renames that fail,
 * SAVE a file that someone else saves while ours are written, and STALE the start of the name
 * of a file that an earlier run left, with the same process number. */
function patched(t: Tree) {
  const patch = t.write(
    "patch.ts",
    `import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const { chmodSync, fchmodSync, renameSync } = fs;
const say = (text) => fs.writeSync(1, text + "\\n");
let renames = 0;
fs.renameSync = (from, to) => {
  renames++;
  say("renaming");
  Bun.sleepSync(Number(process.env.PAUSE ?? 0));
  if (process.env.FAIL?.split(" ").includes(String(renames))) {
    throw Object.assign(Error("No"), { code: "E" + renames, path: to });
  }
  renameSync(from, to);
};
fs.chmodSync = (path, mode) => {
  say("mode " + (fs.statSync(path).mode & 0o777).toString(8));
  chmodSync(path, mode);
};
if (process.env.STALE) {
  fs.writeFileSync(process.env.STALE + process.pid + ".tmp", "old");
}
fs.fchmodSync = (file, mode) => {
  if (process.env.SAVE) {
    fs.writeFileSync(process.env.SAVE, "{}");
  }
  say("mode " + (fs.fstatSync(file).mode & 0o777).toString(8));
  fchmodSync(file, mode);
};
syncBuiltinESMExports();
`,
  );
  return [
    process.execPath,
    "--no-env-file",
    "--config=/dev/null",
    "--preload",
    patch,
    join(root, "tui/main.ts"),
  ];
}
const yes = (t: Tree, more: Run = {}) => setup(t, { answer: "yes\r", ...more });

unix(
  "a write that fails in either file costs the user none",
  async () => {
    // In KiB: too little for the icon, or only for the list.
    const cases = ["10", "30"].flatMap((size) => [
      { size, own: true },
      { size, own: false },
    ]);
    const all = cases.map(({ size, own }) =>
      home(list, async (t) => {
        if (own) {
          t.write(picture, mine);
        }
        const limit = `trap '' XFSZ; ulimit -c 0 -f ${size}; exec "$@"`;
        const { code, text, asked } = await yes(t, {
          start: ["bash", "-c", limit, "bash", join(root, "pi-hand")],
          env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
        });
        expect([size, own, asked]).toEqual([size, own, 1]);
        // After a question, Bun ends with the signal of the limit. A full disk has none.
        expect([1, 153]).toContain(code);
        expect(text).toContain("Nothing was changed.");
        expect(text).toContain("(EFBIG)");
        asBefore(t, own);
      }),
    );
    await Promise.all(all);
  },
  30_000,
);
unix(
  "a rename that fails costs the user no file",
  async () => {
    const cases = ["1", "2", "3"].flatMap((fail) => [
      { fail, own: true },
      // Without a picture there are only two.
      ...(fail === "3" ? [] : [{ fail, own: false }]),
    ]);
    const all = cases.map(({ fail, own }) =>
      home(list, async (t) => {
        if (own) {
          t.write(picture, mine);
        }
        const before = own && statSync(t.at(picture)).ino;
        const { code, text } = await yes(t, {
          start: patched(t),
          env: { FAIL: fail },
        });
        expect([own, fail, code]).toEqual([own, fail, 1]);
        expect(text).toContain("Nothing was changed.");
        expect(text).toContain(`(E${fail})`);
        asBefore(t, own);
        // The same file, not a copy.
        expect(own && statSync(t.at(picture)).ino).toBe(before);
      }),
    );
    await Promise.all(all);
  },
  30_000,
);
unix("if the old picture cannot come back, it says where that is", () =>
  home(list, async (t) => {
    t.write(picture, mine);
    const { code, text } = await yes(t, {
      start: patched(t),
      env: { FAIL: "3 4" },
    });
    expect(code).toBe(1);
    expect(text).not.toContain("Nothing was changed.");
    // The first error, not the second.
    expect(text).toContain("(E3)");
    const place = /Your old file is now (.*)/u.exec(text)?.[1] ?? "";
    expect(dirname(place)).toBe(t.at(app, "my-icons"));
    expect(readFileSync(place, "utf8")).toBe(mine);
    expect(read(t)).toBe(list);
  }),
);
unix("Ctrl+C after yes waits until both files are done", () =>
  home(list, async (t) => {
    t.write(picture, mine);
    const { code, text } = await yes(t, {
      start: patched(t),
      env: { PAUSE: "300" },
      then: { at: "renaming", type: "\u0003" },
    });
    expect(text).toContain("^C");
    expect([code, text.includes("Done.")]).toEqual([0, true]);
    expect(read(t)).toContain('"pi-hand"');
    expect(readFileSync(t.at(picture)).equals(image)).toBe(true);
    expect(readdirSync(t.at(app, "my-icons"))).toEqual(["pi-hand.png"]);
    expect(readdirSync(t.at(app))).toHaveLength(2);
  }),
);
unix("a new file is private until it has the mode of the old one", () =>
  home(list, async (t) => {
    chmodSync(t.at(file), 0o640);
    const { text } = await yes(t, { start: patched(t) });
    expect(text.match(/mode \d+/gu)).toEqual(["mode 600", "mode 600"]);
    expect(statSync(t.at(file)).mode & 0o777).toBe(0o640);
  }),
);
user("another mode, or no icon any more, is a change during the question", () =>
  home(list, async (t) => {
    const copied = Bun.spawnSync(
      [process.execPath, "scripts/runtime.mjs", "source", t.dir("install")],
      { cwd: root },
    );
    expect(copied.exitCode).toBe(0);
    symlinkSync(join(root, "node_modules"), t.at("install/node_modules"));
    const media = t.at("install/media/pi-hand-icon-256.png");
    for (const during of [
      () => chmodSync(t.at(file), 0o444),
      () => chmodSync(t.at(file), 0o600),
      () => renameSync(media, `${media}.gone`),
    ]) {
      const { code, text, asked } = await yes(t, {
        start: ["bash", t.at("install/pi-hand")],
        during,
      });
      expect([code, asked]).toEqual([1, 1]);
      expect(text).toContain("has changed in the meantime");
      asBefore(t, false);
      chmodSync(t.at(file), 0o644);
    }
  }),
);
unix("a file that is saved while ours are written keeps what was saved", () =>
  home(list, async (t) => {
    const { code, text } = await yes(t, {
      start: patched(t),
      env: { SAVE: t.at(file) },
    });
    expect(code).toBe(1);
    expect(text).toContain("has changed in the meantime");
    expect(text).not.toContain("To do it yourself");
    expect(read(t)).toBe("{}");
    expect(readdirSync(t.at(app))).toEqual(["programs.json"]);
  }),
);
unix("a new folder for icons is no change, also behind a link", () =>
  home(undefined, async (t) => {
    t.write("real/programs.json", "{}");
    symlinkSync(t.at("real"), t.at("linked"));
    const env = { HERDR_APP_HOME: t.at("linked") };
    expect((await yes(t, { env })).text).toContain("Done.");
    expect(read(t, "real/programs.json")).toContain('"pi-hand"');
    expect(existsSync(t.at("real/my-icons/pi-hand.png"))).toBe(true);
  }),
);
unix("a file that an earlier run left is not in the way", () =>
  home(list, async (t) => {
    const env = { STALE: t.at(app, ".programs.json.") };
    const { code } = await yes(t, { start: patched(t), env });
    expect(code).toBe(0);
    const [stale = "", ...more] = readdirSync(t.at(app)).filter((name) =>
      name.startsWith("."),
    );
    expect(more).toEqual([]);
    expect(read(t, join(app, stale))).toBe("old");
  }),
);
unix("with another icon, nothing looks at the place of ours", () =>
  home('{"programs":{"pi-hand":{"icon":"a.svg"}}}', async (t) => {
    t.dir(app, "my-icons");
    symlinkSync("nowhere", t.at(picture));
    expect(await yes(t)).toMatchObject({ code: 0, asked: 1 });
    expect(read(t)).toContain('"run":["pi-hand"]');
  }),
);
unix("only y and yes are a yes", () =>
  home(list, async (t) => {
    for (const answer of ["ye\u017f\r", "ye\r", "yes yes\r"]) {
      const { text } = await yes(t, { answer });
      expect([answer, text.includes("Cancelled.")]).toEqual([answer, true]);
    }
    asBefore(t, false);
    expect((await yes(t, { answer: "YeS\r" })).text).toContain("Done.");
  }),
);
unix("a link with .. behind another link leads where the system says", () =>
  home(undefined, async (t) => {
    t.write("far/list.json", "{}");
    t.write(`${app}/list.json`, "{}");
    t.dir("far/away");
    symlinkSync(t.at("far/away"), t.at(app, "link"));
    symlinkSync("link/../list.json", t.at(file));
    expect((await yes(t)).code).toBe(0);
    expect(read(t, "far/list.json")).toContain('"pi-hand"');
    expect(read(t, `${app}/list.json`)).toBe("{}");
  }),
);

const steps = async (t: Tree) => {
  const { code, text } = await setup(t, {});
  expect(code).toBe(1);
  return text.slice(text.indexOf("To do it yourself"));
};
unix("the steps by hand fit what is there", async () => {
  await home('{"programs":{"pi-hand":{"icon":"a.svg"}}}', async (t) => {
    const text = await steps(t);
    expect(text).toContain('to your own entry "pi-hand" in ' + t.at(file));
    expect(text).toContain(
      '  "name": "pi-hand",\n  "tint": false,\n  "run": ["pi-hand"]\n',
    );
    expect(text).not.toMatch(/"icon"|"pi-hand": |copy|cp /u);
  });
  await home(undefined, async (t) => {
    const text = await steps(t);
    const [, whole = ""] = /with this in it:\n\n(.*?)\n\n/su.exec(text) ?? [];
    expect(JSON.parse(whole)).toEqual({
      programs: JSON.parse(`{${entryText}}`) as unknown,
    });
    expect(text).toContain('cp "$(pi-hand icon)"');
  });
  await home('{"programs":{}}', async (t) => {
    t.write(picture, mine);
    const text = await steps(t);
    expect(text).toContain(entryText);
    expect(text).toContain("over the picture that is there");
  });
  const complete = `{"programs":{${entryText}}}`;
  await home(complete, async (t) => {
    const text = await steps(t);
    expect(text).not.toContain("programs.json");
    expect(text).toContain('cp "$(pi-hand icon)"');
    expect(existsSync(t.at(app, "my-icons"))).toBe(false);
  });
});
