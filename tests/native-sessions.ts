// Sessions and `@` in the native client, on real Pi: what is on the screen, in the
// files and in the next request. Like tests/fork-scenes.ts and tests/at-scenes.ts for
// the TypeScript client. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { program } from "../dev/client-program.ts";
import { required } from "./required.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";

const [client, only] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-sessions.ts NATIVE_CLIENT [SCENE]");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, requests, server } = await import("./fixture.ts");

// An extension that opens sessions by itself, or keeps one from being copied.
const switcher = `export default function (pi) {
  pi.registerCommand("jump", { description: "open a new session", handler: async (_, ctx) => {
    await ctx.newSession();
  } });
  pi.on("session_before_fork", (_, ctx) => (globalThis.refuse ? { cancel: true } : undefined));
  pi.registerCommand("refuse", { description: "keep the session", handler: async (_, ctx) => { globalThis.refuse = !globalThis.refuse; ctx.ui.notify("REFUSE " + globalThis.refuse); } });
}
`;
function launch(home: string, cwd: string, agent: string, args: Array<string>) {
  return nativeTerminal(
    [
      ...program(client ?? ""),
      "--provider",
      "localtest",
      "--model",
      "fixture",
      "--no-mcp",
      ...args,
    ],
    cwd,
    {
      ...isolatedEnv(home, agent),
      LANG: "C.UTF-8",
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(
        import.meta.dir,
        "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
      ),
      PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
      PI_HAND_RUNTIME: "pi-hand TEST",
      PI_HAND_PLATFORM: "TEST-CPU",
    },
    { cols: 110, rows: 40 },
  );
}
function saved(sessions: string, id: string) {
  const all = readdirSync(sessions).flatMap((dir) =>
    readdirSync(join(sessions, dir)).map((name) => join(sessions, dir, name)),
  );
  return required(all.find((path) => path.endsWith(`${id}.jsonl`)));
}
function addSkill(agent: string) {
  mkdirSync(join(agent, "skills/tidy"), { recursive: true });
  writeFileSync(
    join(agent, "skills/tidy/SKILL.md"),
    "---\nname: tidy\ndescription: Tidies up.\n---\nTidy.",
  );
}
type Lab = Awaited<ReturnType<typeof open>>;
async function open(args: Array<string> = [], from?: { home: string }) {
  const home =
    from?.home ?? realpathSync(mkdtempSync(join(tmpdir(), "hand-sessions-")));
  const cwd = join(home, "project");
  const agent = join(home, "agent");
  if (!from) {
    mkdirSync(cwd);
    mkdirSync(join(agent, "extensions"), { recursive: true });
    await configure(agent);
    writeFileSync(join(agent, "extensions/switcher.js"), switcher);
    addSkill(agent);
  }
  const terminal = await launch(home, cwd, agent, args);
  const sessions = join(agent, "sessions");
  const lab = {
    ...terminal,
    home,
    cwd,
    idle: () => terminal.waitFor("? for shortcuts"),
    path: (id: string) => saved(sessions, id),
    /** Each saved session, by the end of its ID. */
    files: () =>
      new Map(
        (existsSync(sessions) ? readdirSync(sessions) : []).flatMap((dir) =>
          readdirSync(join(sessions, dir)).map((name): [string, string] => [
            name.slice(-14, -6),
            readFileSync(join(sessions, dir, name), "utf8"),
          ]),
        ),
      ),
    async ask(text: string) {
      const n = requests.length;
      await lab.idle();
      fixture.reply = `END-${text}`;
      terminal.keys(text);
      await terminal.waitFor(text);
      terminal.keys("Enter");
      await terminal.waitFor(`END-${text}`);
      await lab.idle();
      assert.equal(requests.length, n + 1, `one request for ${text}`);
    },
    /** What the user said in the last request. */
    got(expected: Array<string>) {
      const said = required(requests.at(-1)).messages.flatMap((m) =>
        m.role === "user" ? [text(m.content)] : [],
      );
      assert.deepEqual(said, expected);
    },
    async command(name: string, mark: string | RegExp) {
      await lab.idle();
      terminal.keys(`/${name}`);
      await terminal.waitFor(`/${name}`);
      terminal.keys("Enter");
      await terminal.waitFor(mark);
    },
    match(mark: RegExp) {
      return required(mark.exec(terminal.screen()));
    },
  };
  return lab;
}
function text(content: string | Array<object>) {
  return typeof content === "string"
    ? content
    : content.map((part) => ("text" in part ? String(part.text) : "")).join("");
}
async function rename(lab: Lab, name: string) {
  await lab.command(`rename ${name}`, "Session renamed.");
  await lab.idle();
}
const receipt =
  /Forked from ([0-9a-f]{8}) · (.+?) *\n +Now in {6}([0-9a-f]{8}) · (.+?) *\n/u;
async function clone(lab: Lab) {
  await lab.command("clone", receipt);
  const [, from, , to] = lab.match(receipt);
  await lab.idle();
  return [required(from), required(to)] as const;
}
function plant(lab: Lab) {
  for (const path of [
    "README.md",
    "src/pump.ts",
    "src/valves/valve-a.ts",
    "my notes/row 9.md",
    "node_modules/x/valve.js",
  ]) {
    mkdirSync(dirname(join(lab.cwd, path)), { recursive: true });
    writeFileSync(join(lab.cwd, path), "synthetic\n");
  }
}

const scenes: Record<string, (lab: Lab) => Promise<void>> = {
  /** What the session is and has used, also during a run, and where a fork is from. */
  async overview(lab) {
    const { keys, waitFor, screen } = lab;
    await lab.command("skills", "/skill:tidy  skill · Tidies up.");
    await lab.ask("Hello");
    const { promise, resolve: release } = Promise.withResolvers<void>();
    fixture.hold = promise;
    keys("Go on", "Enter");
    await waitFor("enter queues a message");
    const n = requests.length;
    keys("/status");
    await waitFor("› /status");
    keys("Enter");
    await waitFor(/Runtime +pi-hand TEST/u);
    await waitFor(/Frontend +Native preview · TEST-CPU/u);
    await waitFor(/Model +fixture · off · localtest/u);
    await waitFor(/This session +replies 1 · tool calls 0/u);
    await waitFor(/Extras .* 1 skill commands/u);
    assert.doesNotMatch(screen(), /Fork of/u);
    fixture.hold = undefined;
    release();
    await rename(lab, "First one");
    await lab.command("clone", "Forked from");
    await lab.command("usage", /Fork of +\S+ · First one/u);
    assert.ok(requests.length <= n + 1);
  },
  async forks(lab) {
    await lab.command("clone", "Nothing to fork yet. Send a message first.");
    await lab.ask("ONE");
    await rename(lab, "Valve B");
    await lab.command("refuse", "REFUSE true");
    await lab.idle();
    await lab.command("clone", "Fork cancelled.");
    await lab.command("refuse", "REFUSE false");
    const [original, fork] = await clone(lab);
    assert.match(lab.screen(), /Now in {6}[0-9a-f]{8} · Valve B · fork 1/u);
    const before = lab.files().get(original);
    await lab.ask("TWO");
    lab.got(["ONE", "TWO"]);
    assert.equal(lab.files().get(original), before);
    assert.match(required(lab.files().get(fork)), /TWO/u);

    // Families, the latest prompt, and where the open one is from.
    await lab.command("resume", "Resume · type to filter by name or ID");
    await lab.waitFor(
      new RegExp(
        ` ❯ ${original}  Valve B .*\\n {3}${fork}  └ Valve B · fork 1 .* · fork of ${original} · current\\n Latest prompt: ONE`,
        "u",
      ),
    );
    lab.keys("zzz");
    // One z is enough for no match. Without this, "zzz" would be gone before it was there.
    await lab.waitFor("› zzz");
    await lab.waitFor("No matches");
    lab.keys("Escape");
    await lab.waitFor("zzz", true);
    // What follows Enter waits for the session, and is not sent before.
    await lab.command("resume", "Resume · type to filter");
    lab.keys(original);
    await lab.waitFor(` ❯ ${original}`);
    const sent = requests.length;
    lab.keys("\rMAIN");
    await lab.waitFor(new RegExp(`Now in ${original} · Valve B *\\n`, "u"));
    await lab.idle();
    await lab.waitFor("MAIN");
    assert.equal(requests.length, sent);
    fixture.reply = "END-MAIN";
    lab.keys("Enter");
    await lab.waitFor("END-MAIN");
    lab.got(["ONE", "MAIN"]);

    // One that changes while it is listed is not opened.
    await lab.command("resume", "Resume · type to filter");
    lab.keys(fork);
    await lab.waitFor(` ❯ ${fork}`);
    appendFileSync(lab.path(fork), "\n");
    lab.keys("Enter");
    await lab.waitFor("Session changed or missing. Refresh with /resume.");

    await lab.command("resume", "Resume · type to filter");
    lab.keys(fork);
    await lab.waitFor(` ❯ ${fork}`);
    lab.keys("Enter");
    await lab.waitFor(
      `Now in ${fork} · Valve B · fork 1 · fork of ${original}`,
    );
    await lab.ask("DEEP");
    lab.got(["ONE", "TWO", "DEEP"]);
  },
  async "fork before a prompt"(lab) {
    await lab.ask("ONE");
    await lab.ask("TWO");
    await lab.ask("THREE");
    await lab.command(
      "fork",
      / ❯ Copy whole conversation *\n {3}Before: THREE *\n {3}Before: TWO *\n {3}Before: ONE/u,
    );
    lab.keys("\u001b[B\u001b[B");
    await lab.waitFor(" ❯ Before: TWO");
    lab.keys("Enter");
    await lab.waitFor("Its text is back in the editor, pictures are not.");
    await lab.waitFor(/─\n› *TWO/u);
    await lab.idle();
    assert.equal(requests.length, 3);
    fixture.reply = "AFTER";
    lab.keys(" AGAIN");
    await lab.waitFor("TWO AGAIN");
    lab.keys("Enter");
    await lab.waitFor("AFTER");
    lab.got(["ONE", "TWO AGAIN"]);

    // Before the first prompt nothing is saved yet.
    await lab.command("fork", "Before: ONE");
    lab.keys("\u001b[A");
    await lab.waitFor(" ❯ Before: ONE");
    lab.keys("Enter");
    await lab.waitFor("Not saved until you send a message.");
  },
  async "an extension opens a session"(lab) {
    await lab.ask("ONE");
    const first = required(Array.from(lab.files().keys())[0]);
    await lab.idle();
    lab.keys("/jump");
    await lab.waitFor("open a new session");
    // Typed before the new session is known, so it belongs to the first.
    lab.keys("\r\rDRAFT\r");
    await lab.waitFor("END-ONE", true);
    await lab.idle();
    assert.equal(requests.length, 1);
    await lab.ask("NEW");
    lab.got(["NEW"]);
    assert.doesNotMatch(lab.screen(), /DRAFT/u);
    await lab.command("resume", "Resume · type to filter");
    lab.keys(first);
    await lab.waitFor(` ❯ ${first}`);
    lab.keys("Enter");
    await lab.waitFor(`Now in ${first}`);
    await lab.command("recover", /─\n› *DRAFT/u);
  },
  async "files without Git"(lab) {
    plant(lab);
    await lab.idle();
    lab.keys("Look at @valve-");
    await lab.waitFor(/ ❯ src\/valves\/valve-a\.ts/u);
    assert.doesNotMatch(lab.screen(), /valve\.js/u);
    lab.keys("\t");
    await lab.waitFor(/Look at src\/valves\/valve-a\.ts/u);
    await lab.waitFor("❯", true);
    // Folder by folder. Enter takes a row and does not send.
    lab.keys("and @sr");
    await lab.waitFor(/ ❯ src\//u);
    lab.keys("Enter");
    await lab.waitFor(/ ❯ src\/pump\.ts/u);
    lab.keys("Enter");
    await lab.waitFor(/and src\/pump\.ts/u);
    lab.keys("and @row");
    await lab.waitFor(/ ❯ my notes\/row 9\.md/u);
    lab.keys("Enter");
    await lab.waitFor('"my notes/row 9.md"');
    assert.equal(requests.length, 0);
    fixture.reply = "FOUND";
    lab.keys("Enter");
    await lab.waitFor("FOUND");
    lab.got([
      'Look at src/valves/valve-a.ts and src/pump.ts and "my notes/row 9.md" ',
    ]);
  },
  async "files with a fast Enter"(lab) {
    plant(lab);
    execGit(lab.cwd);
    await lab.idle();
    // The Enter waits for the list, takes its first row, and sends nothing.
    lab.keys("Compare @pump\r");
    await lab.waitFor("Compare src/pump.ts");
    assert.equal(requests.length, 0);
    lab.keys("with @../");
    await lab.waitFor(/ \.\.\/agent\/ +folder/u);
    lab.keys("Escape");
    await lab.waitFor("❯", true);
    fixture.reply = "SENT";
    lab.keys("Enter");
    await lab.waitFor("SENT");
    lab.got(["Compare src/pump.ts with @../"]);
    // Without a match it is text.
    fixture.reply = "PERSON";
    await lab.idle();
    lab.keys("Ask @Nadia\r");
    await lab.waitFor("PERSON");
    lab.got(["Compare src/pump.ts with @../", "Ask @Nadia"]);
  },
  async "a short ID at launch"(lab) {
    await lab.ask("ONE");
    const id = required(Array.from(lab.files().keys())[0]);
    await quit(lab);
    const next = await open(["--resume", id], lab);
    try {
      await next.waitFor("END-ONE");
      await next.ask("TWO");
      next.got(["ONE", "TWO"]);
      await quit(next);
    } finally {
      await next.close();
    }
    const wrong = await open(["--resume", "00000000"], lab);
    try {
      await wrong.waitFor("No matching saved session in this project.");
      assert.equal(await wrong.exit(5000), 1);
    } finally {
      await wrong.close();
    }
  },
};
function execGit(cwd: string) {
  const run = Bun.spawnSync([required(Bun.which("git")), "init", "-q", cwd], {
    stdin: "ignore",
  });
  assert.equal(run.exitCode, 0);
  writeFileSync(join(cwd, ".gitignore"), "node_modules\n");
}
async function quit(lab: Lab) {
  lab.keys("/quit");
  await lab.waitFor("/quit");
  lab.keys("Enter");
  assert.equal(await lab.exit(8000), 0, `Expected to quit:\n${lab.screen()}`);
}

// One model answers all, so one scene at a time talks to it.
if (only) {
  const lab = await open();
  try {
    await required(scenes[only])(lab);
    if (!only.startsWith("a short ID")) {
      await quitAnyDraft(lab);
    }
  } catch (error) {
    console.error(lab.screen());
    throw error;
  } finally {
    await lab.close();
    await removeFolder(lab.home);
    await server.stop(true);
  }
} else {
  await server.stop(true);
  const names = Object.keys(scenes);
  const runs = await Promise.all(
    names.map(async (name) => {
      const run = Bun.spawn(
        [process.execPath, "--no-env-file", import.meta.path, client, name],
        { stdout: "pipe", stderr: "pipe" },
      );
      const said = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
      ]);
      return (await run.exited) ? `${name}:\n${said.join("\n")}` : "";
    }),
  );
  const failed = runs.filter(Boolean);
  if (failed.length) {
    throw Error(failed.join("\n\n"));
  }
  console.log(`Native sessions and files: ${names.join(", ")} passed.`);
}
async function quitAnyDraft(lab: Lab) {
  await lab.idle();
  if (!lab.screen().includes("Ask anything")) {
    lab.clear();
    await lab.waitFor("Ask anything");
  }
  await quit(lab);
}
