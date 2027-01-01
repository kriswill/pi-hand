// Presses Tab in real shells that load the line of docs/CLIENT.md, with a temporary home.
import { expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { completions } from "../tui/completions.ts";
import { tree } from "./config-fixture.ts";
import type { terminalDriver } from "./terminal-driver.ts";

const root = resolve(import.meta.dir, "..");
const supported =
  (process.platform === "linux" && ["x64", "arm64"].includes(process.arch)) ||
  (process.platform === "darwin" && process.arch === "arm64");
const guide = readFileSync(join(root, "docs/CLIENT.md"), "utf8");
/** The very line that the guide says to add. */
function documented(shell: string) {
  const line = guide
    .split("\n")
    .find((text) =>
      new RegExp(`^(?:eval .*)?pi-hand completions ${shell}\\b`, "u").test(
        text,
      ),
    );
  if (!line) {
    throw Error(`No line for ${shell} in docs/CLIENT.md`);
  }
  return line;
}
type Shell = {
  shell: string;
  command: Array<string>;
  rc: string;
  text: string;
};
const prompt = "READY> ";
const zsh = (before: string, after = ""): Shell => ({
  shell: "zsh",
  // Without the system's own settings, which may run compinit or move .zshrc.
  command: ["-f", "-i"],
  rc: ".zshrc",
  text: `PATH=$TEST_PATH\nPS1='${prompt}'\n${before}\n${documented("zsh")}\n${after}\n`,
});
const compinit = "autoload -Uz compinit && compinit -D";
const bash = (before: string, after = ""): Shell => ({
  shell: "bash",
  command: ["--noprofile", "-i"],
  rc: ".bashrc",
  text: `PATH=$TEST_PATH\nPS1='${prompt}'\n${before}\n${documented("bash")}\n${after}\n`,
});
const fish = (before: string, after = ""): Shell => ({
  shell: "fish",
  command: ["-i"],
  rc: ".config/fish/config.fish",
  text: `set -gx PATH (string split : $TEST_PATH)\nfunction fish_prompt; printf '${prompt}'; end\nset -g fish_greeting\n${before}\n${documented("fish")}\n${after}\n`,
});
const shells: Record<string, Shell> = {
  "bash without bash-completion": bash(""),
  "bash with set -euf": bash("set -euf"),
  "zsh after compinit": zsh(compinit),
  "zsh before compinit": zsh("", compinit),
  "zsh with KSH_ARRAYS": zsh(`setopt KSH_ARRAYS\n${compinit}`),
  fish: fish(""),
};
const title = "it's $(touch ran) `touch ran` a:b %F{red}";
function setup(rc: string, text: string) {
  const t = tree();
  const project = t.dir("home/project");
  t.write(`home/${rc}`, text);
  for (const file of ["some dir/a file", "quoted plain", "quoted $literal"]) {
    t.write(`home/project/${file}.toml`, "");
  }
  t.write("home/project/run `touch ran` $(touch ran).toml", "");
  t.dir("bin");
  t.write("home/old/pi-hand", "#!/bin/sh\necho no >&2\nexit 1\n", 0o755);
  t.write("home/project/pi-hand", "#!/bin/sh\necho resume >ran\n", 0o755);
  for (const name of ["ph", "pi-hand"]) {
    symlinkSync(join(root, "pi-hand"), t.at("bin", name));
  }
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = t.at("agent");
  const dir = SessionManager.create(project).getSessionDir();
  if (old === undefined) {
    delete process.env.PI_CODING_AGENT_DIR;
  } else {
    process.env.PI_CODING_AGENT_DIR = old;
  }
  mkdirSync(dir, { recursive: true });
  for (const [n, name] of ["Older", title].entries()) {
    // The newer one comes last in the alphabet and first on the screen.
    const id = `01234567-89ab-7def-8000-0000${n ? "f" : "a"}1234567`;
    const file = join(dir, `2026-12-19T06-15-18-755Z_${id}.jsonl`);
    const entries = [
      { type: "session", id, cwd: project },
      { type: "message", message: { role: "user", content: "x" } },
      { type: "session_info", name },
    ];
    writeFileSync(file, entries.map((e) => `${JSON.stringify(e)}\n`).join(""));
    utimesSync(file, 1_790_000_000 + n, 1_790_000_000 + n);
  }
  return { t, project };
}
type Use = {
  start: () => Promise<void>;
  /** Types, presses Tab and types on. Returns the whole screen. */
  line: (typed: string, want: string) => Promise<string>;
  driver: ReturnType<typeof terminalDriver>;
  project: string;
};
/** A test with one shell and the settings file that it starts with. */
function inShell(
  name: string,
  { shell, command, rc, text }: Shell,
  use: (use: Use) => Promise<void>,
) {
  const program = Bun.which(shell);
  const missing = !program;
  test.concurrent.skipIf(!supported || missing)(
    `${name}${missing ? " (skipped: not on PATH)" : ""}`,
    async () => {
      const { terminalDriver: open } = await import("./terminal-driver.ts");
      const { t, project } = setup(rc, text);
      const path = `${t.at("bin")}:${process.env.PATH}`;
      const env = {
        HOME: t.at("home"),
        PATH: path,
        // The system's settings can change the other one.
        TEST_PATH: path,
        PI_CODING_AGENT_DIR: t.at("agent"),
        LANG: "C.UTF-8",
      };
      const driver = open(project, env, 10_000);
      const start = async () => {
        driver.start([program ?? "", ...command], 100, 30);
        if (shell === "zsh") {
          driver.keys("source ~/.zshrc; clear", "Enter");
        }
        await driver.until(
          (text) => text.trim() === prompt.trim(),
          "only a prompt",
        );
      };
      const line = async (typed: string, want: string) => {
        await start();
        driver.keys(typed, "Tab");
        // The screen leaves out a space at the end, so type on.
        await driver.waitFor(want.trimEnd());
        driver.keys("END");
        await driver.waitFor(`${want}END`);
        return driver.screen().trim();
      };
      try {
        await use({ start, line, driver, project });
        driver.close();
        expect(existsSync(join(project, "ran"))).toBe(false);
      } finally {
        driver.close();
        t.remove();
      }
    },
    60_000,
  );
}
for (const [name, settings] of Object.entries(shells)) {
  const { shell } = settings;
  inShell(`Tab in ${name}`, settings, async ({ start, line, driver }) => {
    await line("ph res", `${prompt}ph resume `);
    await line("pi-hand resume 25ff63a8 --thi", "25ff63a8 --thinking ");
    await line("ph --config some", String.raw`--config some\ dir/`);
    await line(
      String.raw`ph --config some\ dir/a`,
      String.raw`some\ dir/a\ file.toml `,
    );
    // One without the argument, one that is missing and one of the project.
    for (const program of ["~/old/pi-hand", "~/none/ph", "./pi-hand"]) {
      const typed = prompt + program + " res";
      expect(await line(`${program} res`, typed)).toBe(`${typed}END`);
    }
    await line("ph wasm resume a", "ph wasm resume a1234567 ");
    await line("ph setup her", "ph setup herdr ");
    // The newest first. zsh and fish may put it in at once.
    await start();
    driver.keys("ph resume ", "Tab");
    await Bun.sleep(shell === "bash" ? 1200 : 0);
    driver.keys("Tab");
    await driver.waitFor("a1234567");
    const screen = await driver.waitFor("f1234567");
    const list = screen.slice(screen.indexOf("\n"));
    expect(list.indexOf("f1234567")).toBeLessThan(list.indexOf("a1234567"));
    expect(screen.includes(title)).toBe(shell !== "bash");
  });
}
for (const settings of [bash(""), bash("set -euf")]) {
  inShell(
    "bash offers no file inside double quotes that would expand there",
    settings,
    async ({ line }) => {
      await line('ph --config "quo', '--config "quoted plain.toml" ');
      await line('ph --config "run', '--config "run');
      // A folder closes the quotes first, as for cat.
      await line('ph --config "some', '--config "some dir"/');
      await line('ph --config "some dir/a', '"some dir/a file.toml" ');
      await line('ph --config "$HOME/proj', '--config "$HOME/project"/');
      await line('ph --config "~/proj', '/project"/');
      await line(
        "ph --config run",
        "run\\ \\`touch\\ ran\\`\\ \\$\\(touch\\ ran\\).toml ",
      );
    },
  );
}
const widget = "own() LBUFFER+=MINE\nzle -N expand-or-complete own";
inShell(
  "zsh without compinit keeps the user's own Tab",
  zsh(widget),
  async ({ line }) => {
    const want = `${prompt}ph resMINE`;
    expect(await line("ph res", want)).toBe(`${want}END`);
  },
);
/** One that fish loads at the first Tab. */
const fishFile = (dir: string) =>
  `mkdir -p ${dir}; echo complete -c ph -f -a resmine >${dir}/ph.fish`;
/** The user's own ph, as an alias, a function and a completion. */
const own = {
  bash: {
    make: bash,
    forms: ["alias ph=true", "ph() { :; }", "complete -W resmine ph"],
  },
  zsh: {
    make: (before: string, after?: string) =>
      zsh(`${compinit}\n${before}`, after),
    forms: [
      "alias ph=true",
      "ph() { :; }",
      "own() compadd resmine\ncompdef own ph",
    ],
  },
  fish: {
    make: fish,
    forms: [
      "alias ph=true",
      "function ph; end",
      "complete -c ph -f -a resmine",
      fishFile("~/.config/fish/completions"),
      `${fishFile("~/more")}; set -a fish_complete_path ~/more`,
    ],
  },
};
for (const [shell, { make, forms }] of Object.entries(own)) {
  for (const form of forms) {
    for (const [place, settings] of [
      ["before", make(form)],
      ["after", make("", form)],
    ] as const) {
      inShell(
        `${shell} leaves the user's ph alone, ${place} our line: ${form}`,
        settings,
        async ({ line }) => {
          const mine = form.includes("resmine") ? "mine " : "";
          await line("ph res", `${prompt}ph res${mine}`);
          await line("pi-hand res", `${prompt}pi-hand resume `);
        },
      );
    }
  }
}
test.skipIf(process.platform === "win32")(
  "another program with the name ph is left alone",
  () => {
    const t = tree();
    try {
      t.write("foreign/ph", "#!/bin/sh\n", 0o755);
      t.write("mine/pi-hand", "#!/bin/sh\n", 0o755);
      t.write("shim/ph", '#!/bin/sh\nexec node x/pi-hand.mjs "$@"\n', 0o755);
      symlinkSync(t.at("mine/pi-hand"), t.at("mine/ph"));
      for (const [dir, names] of [
        ["foreign", "pi-hand"],
        ["mine", "pi-hand ph"],
        ["shim", "pi-hand ph"],
        ["none", "pi-hand ph"],
      ] as const) {
        const script = completions("--completions=bash", "pi-hand", t.at(dir));
        expect(/^ *complete .* ph$/mu.test(script)).toBe(names.includes(" "));
        const guide = completions("--completions", "pi-hand", t.at(dir));
        expect(guide).toContain("\nIt works for pi-hand");
        expect(/ for ph\b/u.test(guide)).toBe(names.includes(" "));
        expect(guide).toContain("autoload -Uz compinit && compinit");
      }
    } finally {
      t.remove();
    }
  },
);
