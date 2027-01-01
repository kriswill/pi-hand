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
import { tree } from "./config-fixture.ts";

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
const zsh = (before: string, after = ""): Omit<Shell, "shell"> => ({
  // Without the system's own settings, which may run compinit or move .zshrc.
  command: ["-f", "-i"],
  rc: ".zshrc",
  text: `PATH=$TEST_PATH\nPS1='${prompt}'\n${before}\n${documented("zsh")}\n${after}\n`,
});
const compinit = "autoload -Uz compinit && compinit -D";
const shells: Record<string, Shell> = {
  "bash without bash-completion": {
    shell: "bash",
    command: ["--noprofile", "-i"],
    rc: ".bashrc",
    text: `PATH=$TEST_PATH\nPS1='${prompt}'\n${documented("bash")}\n`,
  },
  "zsh without compinit": { shell: "zsh", ...zsh("") },
  "zsh after compinit": { shell: "zsh", ...zsh(compinit) },
  "zsh before compinit": { shell: "zsh", ...zsh("", compinit) },
  fish: {
    shell: "fish",
    command: ["-i"],
    rc: ".config/fish/config.fish",
    text: `set -gx PATH (string split : $TEST_PATH)\nfunction fish_prompt; printf '${prompt}'; end\nset -g fish_greeting\n${documented("fish")}\n`,
  },
};
const title = "it's $(touch ran) `touch ran` a:b %F{red}";
function setup(rc: string, text: string) {
  const t = tree();
  const project = t.dir("home/project");
  t.write(`home/${rc}`, text);
  t.write("home/project/some dir/a file.toml", "");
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
for (const [name, { shell, command, rc, text }] of Object.entries(shells)) {
  const program = Bun.which(shell);
  const missing = !program;
  test.concurrent.skipIf(!supported || missing)(
    `Tab in ${name}${missing ? " (skipped: not on PATH)" : ""}`,
    async () => {
      const { terminalDriver } = await import("./terminal-driver.ts");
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
      const driver = terminalDriver(project, env, 10_000);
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
        return driver.screen().trim().split("\n").length;
      };
      try {
        await line("ph res", `${prompt}ph resume `);
        await line("pi-hand resume 25ff63a8 --thi", "25ff63a8 --thinking ");
        await line("ph --config some", String.raw`--config some\ dir/`);
        await line(
          String.raw`ph --config some\ dir/a`,
          String.raw`some\ dir/a\ file.toml `,
        );
        // One without the argument, one that is missing and one of the project.
        for (const program of ["~/old/pi-hand", "~/none/ph", "./pi-hand"]) {
          const typed = `${program} res`;
          expect(await line(typed, prompt + typed)).toBe(1);
        }
        await line("ph wasm resume a", "ph wasm resume a1234567 ");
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
