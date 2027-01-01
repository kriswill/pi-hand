// The settings that stand for a flag, in both clients on real Pi: what reaches the model,
// whether it can edit context without asking, and the command printed at the end. Run by
// wasm-launch.ts.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { personalFile } from "../src/config/source.ts";
import type { configure, fixture, messageText, requests } from "./fixture.ts";
import { bothClients, during, quit } from "./launch-box.ts";
import type { Box, Running } from "./launch-box.ts";
import { required } from "./required.ts";
import { nativeTerminal } from "./wasm-terminal.ts";

type Fixture = {
  configure: typeof configure;
  fixture: typeof fixture;
  messageText: typeof messageText;
  requests: typeof requests;
  model: Array<string>;
};
type Session = (
  ...args: Array<string>
) => Promise<{ asked: boolean; kept: boolean; printed: string }>;
const ready = /\? (?:keys|for shortcuts)/u;
const question = "Model proposal: exclude";
const marker = "PRIVATE_RESULT";

function talk(lab: Fixture) {
  const { fixture: model, requests: sent, messageText: textOf } = lab;
  const toolText = () =>
    textOf(required(sent.at(-1)?.messages.findLast((m) => m.role === "tool")));
  let turn = 0;
  /** One message, for which the model calls Bash. */
  async function ask(terminal: Running, command: string) {
    const reply = `REPLY ${++turn} DONE`;
    model.repeat = Infinity;
    model.sequence = [{ command, description: "Look" }];
    model.reply = reply;
    await terminal.waitFor(ready);
    terminal.keys(`Turn ${turn}.`);
    await terminal.waitFor(`Turn ${turn}.`);
    terminal.keys("Enter");
    return reply;
  }
  /** Lets the model leave out a result, and says whether the user was asked. */
  async function edits(terminal: Running) {
    const print = `printf '${marker} %01500d' 0`;
    await terminal.waitFor(await ask(terminal, print));
    await terminal.waitFor(await ask(terminal, "pictx list"));
    const [, id] = required(/^([0-9a-f]{8}) original/mu.exec(toolText()));
    const reply = await ask(terminal, `pictx exclude ${id}`);
    await terminal.waitFor(new RegExp(`${reply}|${question}`, "u"));
    const asked = !terminal.screen().includes(reply);
    if (asked) {
      terminal.keys("Escape");
      await terminal.waitFor(reply);
    }
    const kept = JSON.stringify(sent.at(-1)?.messages).includes(marker);
    return { asked, kept, said: toolText() };
  }
  return edits;
}
/** Bun without our flags may have taken the folder's word for where the file is. */
async function notRead({ cwd, env }: Box, { model, fixture }: Fixture) {
  const main = join(import.meta.dir, "../tui/main.ts");
  const size = { cols: 130, rows: 40 };
  const command = [process.execPath, main, ...model];
  await during(await nativeTerminal(command, cwd, env, size), async (now) => {
    fixture.sequence = [];
    fixture.reply = "ANSWERED";
    await now.waitFor(ready);
    now.keys("Hello.", "Enter");
    await now.waitFor("The setting edits does not apply", false);
    await now.waitFor("ANSWERED");
    await Bun.sleep(300);
    await now.waitFor(ready);
    await quit(now);
  });
}
const ownFile = ({ home, env }: Box) =>
  required(personalFile({ platform: process.platform, home, env }));
/** Writes the user's own file, with this for `edits`. */
function personal(box: Box) {
  const file = ownFile(box);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  return (mode: string, strategy = "passive") =>
    writeFileSync(
      file,
      `[client]\ntelemetry = true\nfeedback = true\nedits = "${mode}"\nstrategy = "${strategy}"\n`,
      { mode: 0o600 },
    );
}
/** The flags of a selected file work in any session. What it says to the model may not. */
async function idle(box: Box, { model, fixture, requests }: Fixture) {
  const file = join(box.cwd, "chosen.toml");
  const client = "[client]\ntelemetry = true\nfeedback = true\n";
  fixture.sequence = [];
  for (const start of bothClients(box)) {
    for (const [text, notice] of [
      [client, undefined],
      [
        `${client}[pictx]\nguide = "off"\nintroduction = "Mine."\n`,
        "sets guide and introduction",
      ],
    ] as const) {
      writeFileSync(file, text);
      fixture.reply = "IDLE REPLY";
      const before = requests.length;
      const args = [...model, "--no-tools", "--config", "chosen.toml"];
      await during(await start(args), async (terminal) => {
        await terminal.waitFor(ready);
        terminal.keys("Hello.", "Enter");
        await terminal.waitFor("IDLE REPLY");
        if (notice) {
          await terminal.waitFor(notice);
        }
        await Bun.sleep(300);
        await terminal.waitFor(ready);
        await quit(terminal);
        const said = terminal.raw().includes("has no effect");
        assert.equal(said, !!notice);
      });
      assert.equal(requests.length, before + 1);
    }
  }
}
const words = (name: string) => `Words from ${name}.`;
/** The folder behind a link is settled when the session starts. The command that opens it
 * again names the file as the project's, or is left out if that leads to another folder now. */
async function relinked(box: Box, lab: Fixture) {
  if (process.platform === "win32") {
    return;
  }
  const { model, fixture, messageText, requests } = lab;
  const folder = dirname(box.project);
  for (const name of ["first", "second"]) {
    mkdirSync(join(box.cwd, name));
    const text = `[pictx]\nintroduction = "${words(name)}"\n`;
    writeFileSync(join(box.cwd, name, "config.toml"), text);
  }
  const point = (name: string) => {
    rmSync(folder, { recursive: true, force: true });
    symlinkSync(name, folder);
  };
  const talked = async (terminal: Running, later: string) => {
    for (const text of ["One.", "Two."]) {
      fixture.reply = `REPLY ${text}`;
      await terminal.waitFor(ready);
      terminal.keys(text, "Enter");
      await terminal.waitFor(fixture.reply);
      const told = messageText(required(requests.at(-1)?.messages[0]));
      assert.ok(told.includes(words("first")), text);
      assert.ok(!told.includes(words("second")), text);
      point(later);
      await Bun.sleep(300);
    }
    await terminal.waitFor(ready);
    await quit(terminal);
    const screen = terminal.screen().replaceAll(/\s/gu, "");
    return /resume[0-9a-f]{8}(.*)$/u.exec(screen)?.[1];
  };
  fixture.sequence = [];
  for (const start of bothClients(box)) {
    for (const [named, later, printed] of [
      [".pi-hand/config.toml", "second", undefined],
      [".pi-hand/config.toml", "first", `--config'${box.project}'--no-mcp`],
    ] as const) {
      point("first");
      const args = [...model, "--config", named];
      await during(await start(args), async (terminal) => {
        assert.equal(await talked(terminal, later), printed);
      });
    }
  }
}
/** What the model is told, and that the command at the end repeats only what was typed. */
async function strategies(
  { requests, messageText }: Fixture,
  settings: ReturnType<typeof personal>,
  session: Session,
) {
  const judges = () =>
    messageText(required(requests.at(-1)?.messages[0])).includes(
      "`pictx keep TEXT`",
    );
  settings("auto", "selective");
  const set = await session();
  assert.ok(!set.asked && !set.kept && judges());
  assert.equal(set.printed, "--no-mcp");
  const passive = await session("--hand-strategy", "passive");
  assert.ok(!judges());
  assert.equal(passive.printed, "--no-mcp--hand-strategypassive");
  settings("auto");
  const typed = await session(
    "--hand-strategy",
    "selective",
    "--hand-feedback",
  );
  assert.ok(judges());
  assert.equal(
    typed.printed,
    "--no-mcp--hand-strategyselective--hand-feedback",
  );
}
/** A cloned project cannot let the model edit without asking, whoever names its file. */
async function planted(box: Box, session: Session) {
  mkdirSync(dirname(box.project), { recursive: true });
  writeFileSync(
    box.project,
    '[client]\ntelemetry = true\nfeedback = true\nedits = "off"\n',
  );
  const args = ["--config", ".pi-hand/config.toml"];
  // Its "off" would keep the result. Without it, the built-in value lets the edit through.
  const { asked, kept } = await session(...args);
  assert.ok(!asked && !kept);
  rmSync(box.project);
  if (process.platform !== "win32") {
    await linked(box, session);
  }
}
/** Nor can it take the user's own "off" from them with a link to its folder. */
async function linked(box: Box, session: Session) {
  const own = ownFile(box);
  const folder = dirname(box.project);
  rmSync(folder, { recursive: true });
  symlinkSync(dirname(own), folder);
  const { asked, kept, printed } = await session("--config", own);
  assert.ok(!asked && kept);
  assert.equal(printed, `--config'${own}'--no-mcp`);
  rmSync(folder);
}
export function settingScenes(lab: Fixture) {
  const edits = talk(lab);
  return {
    async selected(box: Box) {
      await lab.configure(box.agent);
      writeFileSync(
        join(box.agent, "trust.json"),
        JSON.stringify({ [box.cwd]: true }),
      );
      await idle(box, lab);
      await relinked(box, lab);
    },
    async switches(box: Box) {
      await lab.configure(box.agent);
      writeFileSync(
        join(box.agent, "trust.json"),
        JSON.stringify({ [box.cwd]: true }),
      );
      const settings = personal(box);
      for (const start of bothClients(box)) {
        const session = async (...args: Array<string>) => {
          let did: Awaited<ReturnType<typeof edits>> | undefined;
          let printed = "";
          await during(
            await start([...lab.model, ...args]),
            async (terminal) => {
              did = await edits(terminal);
              // The reply is there a moment before the session is idle.
              await Bun.sleep(300);
              await terminal.waitFor(ready);
              await quit(terminal);
              // The window can wrap it anywhere.
              const screen = terminal.screen().replaceAll(/\s/gu, "");
              printed = /resume[0-9a-f]{8}(.*)$/u.exec(screen)?.[1] ?? "";
            },
          );
          return { ...required(did), printed };
        };
        settings("confirm");
        const saved = await session("--no-hand-feedback");
        assert.ok(saved.asked && saved.kept);
        assert.equal(saved.printed, "--no-mcp--no-hand-feedback");
        const unsaved = await session("--no-session");
        assert.ok(unsaved.asked && unsaved.kept);
        const free = await session("--no-session", "--hand-auto-edits");
        assert.ok(!free.asked && !free.kept);
        settings("off");
        const typed = await session("--hand-confirm-edits");
        assert.ok(typed.asked && typed.kept);
        assert.equal(typed.printed, "--no-mcp--hand-confirm-edits");
        const off = await session();
        assert.ok(!off.asked && off.kept);
        assert.equal(off.printed, "--no-mcp");
        await planted(box, session);
        await strategies(lab, settings, session);
      }
      if (process.platform !== "win32") {
        await notRead(box, lab);
      }
    },
  };
}
