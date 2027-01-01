// `pi-hand icon` and `pi-hand setup herdr`, as a user types them, each in a temporary home.
// Nothing here starts the herdr app or looks at the real one's folder.
import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { layout, runtimeFiles } from "../scripts/runtime.mjs";
import { candidates } from "../tui/complete.ts";
import { addEntry, entryText } from "../tui/herdr-programs.ts";
import { tree } from "./config-fixture.ts";

const root = resolve(import.meta.dir, "..");
const unix = test.skipIf(process.platform === "win32");
// Permission bits do not stop root.
const user = test.skipIf(
  process.platform === "win32" || process.getuid?.() === 0,
);
const png = join(root, "media/pi-hand-icon-256.png");
const image = readFileSync(png);
const inline =
  '{ "name": "pi-hand", "icon": "my-icons/pi-hand.png", "tint": false, "run": ["pi-hand"] }';

type Run = {
  /** What to type at the question. Without it there is no terminal. */
  answer?: string;
  /** What happens while the question is open. */
  during?: () => void;
  env?: Record<string, string>;
};
type Tree = ReturnType<typeof tree>;
async function run(
  t: Tree,
  args: Array<string>,
  { answer, during, env = {} }: Run = {},
) {
  let said = "";
  let asked = 0;
  const child = Bun.spawn([join(root, "pi-hand"), ...args], {
    cwd: t.at(),
    env: {
      PATH: process.env.PATH,
      HOME: t.at(),
      PI_CODING_AGENT_DIR: t.at("agent"),
      TERM: "xterm-256color",
      ...env,
    },
    ...(answer === undefined
      ? { stdio: ["ignore", "pipe", "pipe"] }
      : {
          terminal: {
            cols: 400,
            rows: 50,
            data(terminal: Bun.Terminal, bytes: Uint8Array) {
              said += Buffer.from(bytes).toString();
              if (!asked && said.includes("Type yes")) {
                asked++;
                during?.();
                terminal.write(answer);
              }
            },
          },
        }),
  });
  const code = await child.exited;
  if (answer !== undefined) {
    child.terminal?.close();
    return { code, asked, text: said.replaceAll("\r\n", "\n") };
  }
  const { stdout, stderr } = child;
  const out = await new Response(stdout).text();
  return { code, asked, text: out + (await new Response(stderr).text()) };
}
const setup = (t: Tree, more: Run = { answer: "yes\r" }) =>
  run(t, ["setup", "herdr"], more);
const app = ".config/herdr-app";
const file = `${app}/programs.json`;
const picture = `${app}/my-icons/pi-hand.png`;
/** With the folder of the app, and with this programs.json in it. */
async function home(
  text: string | undefined,
  check: (t: Tree) => Promise<void>,
) {
  const t = tree();
  try {
    t.dir(app);
    if (text !== undefined) {
      t.write(file, text);
    }
    await check(t);
  } finally {
    t.remove();
  }
}
const read = (t: Tree, path = file) => readFileSync(t.at(path), "utf8");
/** Neither the file nor the folder has anything new. */
function untouched(t: Tree, text: string | undefined) {
  expect(existsSync(t.at(file)) ? read(t) : undefined).toBe(text);
  expect(readdirSync(t.at(app))).toEqual(
    text === undefined ? [] : ["programs.json"],
  );
}

unix("icon prints the path of a PNG with 256 pixels, and nothing else", () =>
  home(undefined, async (t) => {
    expect(await run(t, ["icon"])).toMatchObject({ code: 0, text: `${png}\n` });
    expect(image.subarray(1, 4).toString()).toBe("PNG");
    expect([image.readUInt32BE(16), image.readUInt32BE(20)]).toEqual([
      256, 256,
    ]);
  }),
);
test("every kind of install has the icon", () => {
  for (const kind of ["source", "npm", "windows"]) {
    expect(layout(kind, runtimeFiles()).files).toContain(
      "media/pi-hand-icon-256.png",
    );
  }
});
unix("without the folder of the app, setup herdr makes nothing", async () => {
  const t = tree();
  try {
    const { code, text, asked } = await setup(t);
    expect([code, asked]).toEqual([1, 0]);
    expect(text).toContain(`there is no folder ${t.at(app)}`);
    expect(text).toContain("on the computer where the herdr app runs");
    expect(existsSync(t.at(".config"))).toBe(false);
  } finally {
    t.remove();
  }
});
unix("a missing programs.json is made, and a second run asks nothing", () =>
  home(undefined, async (t) => {
    const { code, text, asked } = await setup(t);
    expect([code, asked]).toEqual([0, 1]);
    for (const path of [t.at(file), t.at(picture), png]) {
      expect(text).toContain(path);
    }
    expect(text).toContain('"icon": "my-icons/pi-hand.png"');
    const made = read(t);
    expect(JSON.parse(made)).toEqual({
      programs: { "pi-hand": JSON.parse(inline) as unknown },
    });
    expect(readFileSync(t.at(picture)).equals(image)).toBe(true);
    const before = statSync(t.at(file)).ino;
    const again = await setup(t);
    expect([again.code, again.asked]).toEqual([0, 0]);
    expect(again.text).toContain("pi-hand is already in");
    expect(read(t)).toBe(made);
    expect(statSync(t.at(file)).ino).toBe(before);
    expect(readdirSync(t.at(app)).toSorted()).toEqual([
      "my-icons",
      "programs.json",
    ]);
  }),
);
unix("the mode of the file stays", () =>
  home('{"programs":{}}', async (t) => {
    chmodSync(t.at(file), 0o600);
    expect((await setup(t)).code).toBe(0);
    expect(statSync(t.at(file)).mode & 0o777).toBe(0o600);
  }),
);
unix("HERDR_APP_HOME names another folder", () =>
  home("{}", async (t) => {
    t.dir("other app");
    const env = { HERDR_APP_HOME: t.at("other app") };
    expect((await setup(t, { answer: "yes\r", env })).code).toBe(0);
    untouched(t, "{}");
    expect(read(t, "other app/programs.json")).toContain('"pi-hand"');
    expect(existsSync(t.at("other app/my-icons/pi-hand.png"))).toBe(true);
  }),
);
unix("anything but yes changes nothing", () =>
  home('{"programs": {}}\n', async (t) => {
    for (const answer of ["\r", "no\r", "yesterday\r", "\u0003", "\u0004"]) {
      const { code, text, asked } = await setup(t, { answer });
      expect([answer, code, asked]).toEqual([answer, 0, 1]);
      expect(text).toContain("Nothing was changed.");
      untouched(t, '{"programs": {}}\n');
    }
  }),
);
unix("without a terminal it prints the entry and the copy command", () =>
  home('{"programs": {}}\n', async (t) => {
    const { code, text } = await setup(t, {});
    expect(code).toBe(1);
    expect(text).toContain(entryText);
    expect(text).toContain(`cp "$(pi-hand icon)" '${t.at(picture)}'`);
    untouched(t, '{"programs": {}}\n');
  }),
);
unix("a link stays one, and its target is written", () =>
  home(undefined, async (t) => {
    t.write("dotfiles/herdr.json", '{\n  "programs": {}\n}\n');
    symlinkSync("../../dotfiles/herdr.json", t.at(file));
    const { code, text } = await setup(t);
    expect(code).toBe(0);
    expect(text).toContain(t.at(file));
    expect(text).toContain(`really ${t.at("dotfiles/herdr.json")}`);
    expect(lstatSync(t.at(file)).isSymbolicLink()).toBe(true);
    expect(read(t, "dotfiles/herdr.json")).toContain('"pi-hand"');
    expect(readdirSync(t.at("dotfiles"))).toEqual(["herdr.json"]);
  }),
);
/** Refused before the question, with what to do by hand. */
async function refused(t: Tree, why: string) {
  const { code, text, asked } = await setup(t);
  expect([code, asked]).toEqual([1, 0]);
  expect(text).toContain("Nothing was changed.");
  expect(text).toContain(why);
  expect(text).toContain('"run": ["pi-hand"]');
  expect(text).toContain('cp "$(pi-hand icon)"');
  expect(existsSync(t.at(app, "my-icons/pi-hand.png"))).toBe(false);
}
user("a link to a read-only file, as on NixOS, is left alone", () =>
  home(undefined, async (t) => {
    // The folder would let us replace it.
    t.write("store/herdr.json", '{"programs":{}}', 0o444);
    symlinkSync(t.at("store/herdr.json"), t.at(file));
    await refused(t, "cannot be changed (EACCES)");
    chmodSync(t.at("store/herdr.json"), 0o644);
    chmodSync(t.at("store"), 0o555);
    await refused(t, "cannot be changed (EACCES)");
    chmodSync(t.at("store"), 0o755);
    expect(read(t)).toBe('{"programs":{}}');
    unlinkSync(t.at("store/herdr.json"));
    await refused(t, "leads nowhere");
  }),
);
user("a folder for icons that is read only leaves programs.json alone", () =>
  home('{"programs":{}}', async (t) => {
    t.dir(app, "my-icons");
    chmodSync(t.at(app, "my-icons"), 0o555);
    await refused(t, "cannot be changed (EACCES)");
    chmodSync(t.at(app, "my-icons"), 0o755);
    expect(read(t)).toBe('{"programs":{}}');
  }),
);
unix("a file of another kind stays as it is", async () => {
  for (const [text, why] of Object.entries({
    '{"programs": {},}': "not valid JSON",
    "": "not valid JSON",
    '\ufeff{"programs":{}}': "not valid JSON",
    '{"programs": []}': '"programs" in it is not an object',
    '{"programs": null}': '"programs" in it is not an object',
    "[]": "does not hold an object",
    '{"programs":{"pi-hand":true}}': '"pi-hand" in it is not an object',
  })) {
    await home(text, async (t) => {
      await refused(t, why);
      untouched(t, text);
    });
  }
});
unix("a file that changes while the question is open is not written", () =>
  home("{}", async (t) => {
    const other = '{"programs":{"claude":{}}}';
    const { code, text } = await setup(t, {
      answer: "yes\r",
      during: () => void t.write(file, other),
    });
    expect(code).toBe(1);
    expect(text).toContain("has changed in the meantime");
    untouched(t, other);
  }),
);
user("if programs.json cannot be written after all, the icon goes again", () =>
  home(undefined, async (t) => {
    t.write("dotfiles/herdr.json", "{}");
    symlinkSync(t.at("dotfiles/herdr.json"), t.at(file));
    const { code, text } = await setup(t, {
      answer: "yes\r",
      during: () => chmodSync(t.at("dotfiles"), 0o555),
    });
    chmodSync(t.at("dotfiles"), 0o755);
    expect(code).toBe(1);
    expect(text).toContain("Nothing was changed.");
    untouched(t, "{}");
  }),
);
unix("a different picture is replaced only after the question says so", () =>
  home("{}", async (t) => {
    t.write(picture, "mine");
    const no = await setup(t, { answer: "\r" });
    expect(no.text).toContain("It will be replaced.");
    expect(read(t, picture)).toBe("mine");
    expect((await setup(t)).code).toBe(0);
    expect(readFileSync(t.at(picture)).equals(image)).toBe(true);
    // The user can put their own back.
    t.write(picture, "mine");
    expect((await setup(t)).asked).toBe(0);
    expect(read(t, picture)).toBe("mine");
  }),
);
unix("fields of the user's own entry win, and its own icon needs no copy", () =>
  home(
    '{"programs":{"pi-hand":{"name":"Mine","icon":"a.svg","match":["x"]}}}',
    async (t) => {
      const { code, text } = await setup(t);
      expect(code).toBe(0);
      expect(text).toContain("your own entry pi-hand");
      expect(text).not.toContain("Copy the icon");
      expect(read(t)).toBe(
        '{"programs":{"pi-hand":{"name":"Mine","icon":"a.svg","match":["x"],"tint":false,"run":["pi-hand"]}}}',
      );
      expect(readdirSync(t.at(app))).toEqual(["programs.json"]);
    },
  ),
);
unix("a complete entry without its picture gets that only", () => {
  const text = `{"programs":{"pi-hand":${inline}}}`;
  return home(text, async (t) => {
    expect(await setup(t)).toMatchObject({ code: 0, asked: 1 });
    expect(read(t)).toBe(text);
    expect(readFileSync(t.at(picture)).equals(image)).toBe(true);
  });
});

const added = (text: string) => {
  const edit = addEntry(text);
  return "text" in edit ? edit.text : edit.problem;
};
const spread = (unit: string, eol = "\n") =>
  [
    '"pi-hand": {',
    '\t"name": "pi-hand",',
    '\t"icon": "my-icons/pi-hand.png",',
    '\t"tint": false,',
    '\t"run": ["pi-hand"]',
    "}",
  ]
    .join(`${eol}\t\t`)
    .replaceAll("\t", unit);
test("everything else in the file stays: order, indentation, line ends and the end", () => {
  for (const unit of ["\t", "  ", "    "]) {
    for (const eol of ["\n", "\r\n"]) {
      for (const end of ["", eol]) {
        const lines = (...all: Array<string>) =>
          all.join("\n").replaceAll("\t", unit).replaceAll("\n", eol) + end;
        const before = lines(
          "{",
          '\t"z": 1.0,',
          '\t"programs": {',
          '\t\t"b": {',
          '\t\t\t"name": "\\u00e9 } \\" {",',
          '\t\t\t"run": ["b",   "c"]',
          "\t\t}",
          "\t},",
          '\t"a": 1e3',
          "}",
        );
        const behind = `["b",   "c"]${eol}${unit}${unit}}`;
        expect(added(before)).toBe(
          before.replace(
            behind,
            () => `${behind},${eol}${unit}${unit}${spread(unit, eol)}`,
          ),
        );
      }
    }
  }
});
test("the entry is written the way the file is", () => {
  const whole = `"pi-hand": ${inline}`;
  const tight = JSON.stringify({ "pi-hand": JSON.parse(inline) as unknown });
  for (const [before, after] of [
    ["{}", `{"programs":${tight}}`],
    ['{"programs":{}}', `{"programs":${tight}}`],
    ['{"programs": {}}', `{"programs": { ${whole} }}`],
    [
      '{\n  "programs": {\n    "a": { "run": ["a"] }\n  }\n}\n',
      `{\n  "programs": {\n    "a": { "run": ["a"] },\n    ${whole}\n  }\n}\n`,
    ],
    [
      '{\n  "programs": {}\n}',
      `{\n  "programs": {\n    ${spread("  ")}\n  }\n}`,
    ],
    [
      '{\n  "programs": {\n    "pi-hand": {\n      "icon": "my-icons/pi-hand.png"\n    }\n  }\n}',
      '{\n  "programs": {\n    "pi-hand": {\n      "icon": "my-icons/pi-hand.png",\n      "name": "pi-hand",\n      "tint": false,\n      "run": ["pi-hand"]\n    }\n  }\n}',
    ],
    // The last one counts.
    [
      '{"programs":{"x":1},"programs":{"y":2}}',
      `{"programs":{"x":1},"programs":{"y":2,${whole}}}`,
    ],
  ] as const) {
    expect(added(before)).toBe(after);
    expect(added(after)).toBe(after);
  }
});
const offered = (...line: Array<string>) => {
  const found = candidates(line);
  return typeof found === "string"
    ? found
    : found.map(({ value }) => value).join(" ");
};
test("Tab offers icon, and herdr after setup", () => {
  expect(offered("")).toContain(" setup icon ");
  expect(offered("setup", "")).toBe("herdr");
  expect(offered("setup", "--no-wasm", "")).toBe("herdr");
  for (const line of [["setup", "herdr"], ["icon"]]) {
    expect(offered(...line, "")).toBe("");
    expect(offered(...line, "-")).toBe("");
  }
});
unix(
  "no settings file goes with setup herdr or icon, and neither follows wasm",
  () =>
    home("{}", async (t) => {
      t.write("a.toml", "");
      for (const [name, typed] of [
        ["setup", "setup herdr"],
        ["icon", "icon"],
      ] as const) {
        for (const line of [
          `${typed} --config a.toml`,
          `${typed} --config=a.toml`,
          `${typed} --no-wasm --config a.toml`,
        ]) {
          const { code, text } = await run(t, line.split(" "));
          expect([line, code, text]).toEqual([
            line,
            1,
            `${name} takes no options: --config. See pi-hand help.\n`,
          ]);
        }
        const { code, text } = await run(t, ["wasm", ...typed.split(" ")]);
        expect([code, text]).toEqual([
          1,
          `Unexpected word after wasm: ${name}. See pi-hand help.\n`,
        ]);
      }
      untouched(t, "{}");
    }),
);
unix("Tab completes setup her, and offers neither after a settings file", () =>
  home(undefined, async (t) => {
    const tab = async (...line: Array<string>) =>
      (await run(t, ["--complete", "bash", ...line])).text;
    expect(await tab("setup", "her")).toBe("herdr\n");
    for (const file of [["--config", "a.toml"], ["--config=a.toml"]]) {
      expect(await tab(...file, "-")).toContain("--model\n");
      expect(await tab(...file, "-")).not.toMatch(/--setup|--icon/u);
      expect(await tab(...file, "")).toBe("");
    }
  }),
);
