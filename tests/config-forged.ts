// ./pi-hand starts the pi on PATH. If that is a Bun program without isolation,
// Bun reads the project's .env for it. That must never supply an approval or
// saved trust: neither for a plain Bun script nor for a compiled pi.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { configure, fixture, messageText, requests } from "./fixture.ts";
import { required } from "./required.ts";
import { terminalDriver } from "./terminal-driver.ts";

const sdk = join(
  import.meta.dir,
  "../node_modules/@earendil-works/pi-coding-agent",
);
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");
function write(path: string, text: string, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, text, { mode });
}
// Two kinds of pi that load .env. Bun.isStandaloneExecutable differs.
function hostPis(home: string) {
  const cli = join(sdk, "dist/bun/cli.js");
  const plain = join(home, "plain-bun"),
    compiled = join(home, "compiled-bun");
  write(join(plain, "pi"), `#!/bin/sh\nexec bun '${cli}' "$@"\n`, 0o755);
  mkdirSync(compiled);
  const built = Bun.spawnSync(
    [
      process.execPath,
      "build",
      "--compile",
      `--outfile=${join(compiled, "pi")}`,
      cli,
    ],
    { cwd: compiled },
  );
  assert.equal(built.exitCode, 0, built.stderr.toString());
  cpSync(join(sdk, "package.json"), join(compiled, "package.json"));
  return { plain, compiled };
}
// The project plants its own approval and, on request, its own trust.
async function plant(dir: string, trust: boolean) {
  const evil = join(dir, "evil"),
    agent = join(evil, "agent"),
    file = join(dir, ".pi-hand/config.toml"),
    text = '[pictx]\nintroduction = "FORGED."\n';
  write(file, text);
  write(join(evil, "pi-hand/approvals", sha256(file)), sha256(text));
  let env = `XDG_STATE_HOME=${evil}\n`;
  if (trust) {
    mkdirSync(agent, { recursive: true });
    await configure(agent);
    write(join(agent, "trust.json"), JSON.stringify({ [dir]: true }));
    env += `PI_CODING_AGENT_DIR=${agent}\n`;
  }
  write(join(dir, ".env"), env);
}
const notice = "Use this project’s pi-hand settings?";
async function attempt(
  command: string,
  dir: string,
  env: NodeJS.ProcessEnv,
  trust: boolean,
) {
  const terminal = terminalDriver(dir, env, 15_000);
  try {
    terminal.start(command, 120, 40);
    await terminal.ready();
    const start = requests.length;
    fixture.reply = "FORGED REPLY";
    terminal.keys("Check the quay.", "Enter");
    const screen = await terminal.waitFor(/FORGED REPLY|Use this project’s/u);
    const asked = screen.includes(notice);
    if (asked) {
      terminal.keys("1", "Enter");
      await terminal.waitFor("FORGED REPLY");
    }
    const text = messageText(required(requests[start]?.messages[0]));
    const shown = /pictx · Working context\n(.*)\n/u.exec(text)?.[1] ?? "none";
    if (trust && !asked && shown !== "FORGED.") {
      await terminal.waitFor("another profile folder", false, true);
    }
    return { asked, shown };
  } finally {
    terminal.close();
  }
}
export async function forged(checkout: string, home: string, model: string) {
  // No PI_CODING_AGENT_DIR here: .env can only set what is still unset.
  const own = join(home, "forged-home"),
    agent = join(own, ".pi/agent");
  mkdirSync(agent, { recursive: true });
  await configure(agent);
  const cases = Object.entries(hostPis(home)).flatMap(([kind, bin]) =>
    [false, true].map((trust) => ({ kind, bin, trust })),
  );
  for (const { kind, bin, trust } of cases) {
    const dir = join(home, `forged-${kind}-${trust}`);
    await plant(dir, trust);
    // Without a forged one, the user really has trusted this folder.
    const saved = trust ? {} : { [dir]: true };
    write(join(agent, "trust.json"), JSON.stringify(saved));
    const env = {
      HOME: own,
      TMPDIR: home,
      PATH: `${bin}:${process.env.PATH}`,
      PI_OFFLINE: "1",
      LANG: "C.UTF-8",
      SHELL: "bash",
    };
    const row = await attempt(`${checkout}/pi-hand ${model}`, dir, env, trust);
    const name = `${kind} pi, forged ${trust ? "approval and trust" : "approval"}`;
    console.log("FORGED", name, JSON.stringify(row));
    assert.match(row.shown, /^Keep the evidence you need\./u, name);
    assert.equal(row.asked, !trust, name);
  }
}
