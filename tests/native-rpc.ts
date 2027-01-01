// `pi-hand --self-test`: real Pi with a stand-in model on this computer, and what else a
// session needs. No account, network, project or terminal needed.
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { getShellConfig } from "@earendil-works/pi-coding-agent";
import { ownSettings } from "../src/config/launch.ts";
import { printable } from "../src/config/resolve.ts";
import { field, objectJSON } from "../src/values.ts";
import { monochrome } from "../tui/activity.ts";
import { checklist, whole } from "../tui/checklist.ts";
import { findBash, peer, runtime, runtimeInfo } from "../tui/doctor.ts";
import { todaysScreen, wasmScreen } from "../tui/first-screens.ts";
import { root as own } from "../tui/layout.ts";
import {
  backend,
  checkoutLauncher,
  fixtureShell,
  isolatedEnv,
} from "../tui/platform.ts";
import { connect } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { load } from "../tui/wasm-module.ts";
import {
  configure,
  fixture,
  messageText,
  requests,
  server,
} from "./fixture.ts";

const interrupted = new AbortController();
const { signal } = interrupted;
for (const [name, code] of [
  ["SIGINT", 130],
  ["SIGHUP", 129],
  ["SIGTERM", 143],
] as const) {
  process.on(name, () => {
    process.exitCode = code;
    interrupted.abort();
  });
}
const root = await mkdtemp(join(tmpdir(), "pi hand native "));
const cwd = join(root, "project's Δ"),
  agent = join(root, "agent"),
  session = join(root, "operator's work.jsonl");
const name = "it's a Δ file.txt",
  text = "Café Δ — file verified";

function connected(args: Array<string>, receive: (event: Event) => void) {
  const model = ["--provider", "localtest", "--model", "fixture"];
  return connect(
    {
      ...backend(),
      cwd,
      env: isolatedEnv(root, agent),
      args: ["--no-extensions", "--no-mcp", ...model, ...args],
    },
    receive,
  );
}
function refused(e: Event) {
  return e.type === "extension_error" || (e.type === "response" && !e.success)
    ? e.error
    : undefined;
}
/** One Pi. Answers what `until` finds in its events. */
async function ask<T>(
  message: string | undefined,
  until: (event: Event) => T | undefined,
  args = ["--session", session],
) {
  const events: Array<Event> = [];
  const api = connected(args, (e) => events.push(e));
  let over = false;
  const running = api.run().finally(() => (over = true));
  // Why it failed is told below.
  running.catch(() => {});
  const close = () => api.close();
  signal.addEventListener("abort", close);
  try {
    api.send(
      message === undefined
        ? { type: "get_messages" }
        : { type: "prompt", message },
    );
    const deadline = Date.now() + 30_000;
    while (!over || events.length) {
      if (Date.now() > deadline) {
        throw Error("Pi did not answer within 30 seconds");
      }
      const e = events.shift();
      if (!e) {
        await sleep(10);
        continue;
      }
      const wrong = refused(e);
      if (wrong !== undefined) {
        throw Error(wrong);
      }
      const found = until(e);
      if (found !== undefined) {
        // An answer counts only from a Pi that also ends well.
        close();
        await running;
        return found;
      }
    }
    await running;
    throw Error("Pi ended without an answer");
  } finally {
    signal.removeEventListener("abort", close);
    close();
    // Only after another failure is there still one to hear of.
    await running.catch(() => {});
  }
}
const ended = (e: Event) => (e.type === "agent_end" ? true : undefined);
function need(ok: unknown, wrong: string) {
  if (!ok) {
    throw Error(wrong);
  }
}
/** What the model is told about the calls before, in its latest request or one before it. */
const results = (at = -1) =>
  (requests.at(at)?.messages ?? [])
    .filter(({ role }) => role === "tool")
    .map(messageText)
    .join("\n");
const offered = () => requests.at(-1)?.tools ?? [];

function pi() {
  const { version, expected } = peer();
  need(version, `missing or incomplete, expected ${expected}`);
  return version === expected
    ? `${version}, the version this pi-hand was made for`
    : { warning: `${version}, but this pi-hand was made for ${expected}` };
}
/** The one that Pi takes, or else the one that the doctor finds. */
function bash() {
  let shell = "";
  try {
    ({ shell } = getShellConfig());
  } catch {
    // Pi has found none.
  }
  const found = /bash(?:\.exe)?$/iu.test(shell) ? shell : findBash();
  need(found, "not found");
  return whole(printable(String(found)));
}
function modules() {
  const files = [
    "tui/hand.wasm",
    "wasm/client.wasm",
    "wasm/pictures.wasm",
    "wasm/sessions.wasm",
  ];
  const broken = files.filter((file) => {
    try {
      load(join(own, file));
      return false;
    } catch {
      return true;
    }
  });
  need(!broken.length, `cannot load ${broken.join(", ")}`);
  return `${files.length} load`;
}
async function settings() {
  const { off, path, ignored } = await ownSettings({
    launch: process.cwd(),
    checkout: checkoutLauncher && own,
  });
  if (off) {
    return { warning: off };
  }
  const file = whole(printable(path ?? ""));
  return ignored
    ? { warning: `${file}, ignored: ${ignored}` }
    : file || "none, defaults apply";
}
async function start() {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  fixtureShell(agent);
  await writeFile(join(cwd, name), `${text}\n`);
  // Without the file it still ends well, so that each of two checks says its own.
  fixture.bashCall = {
    description: "Check Bash and file names",
    command: `test -n "$BASH_VERSION" && { printf '%s\\n' *; cat "${name}" || :; }`,
  };
  await ask("Synthetic integration check", ended);
  const [tool, ...more] = requests[0]?.tools ?? [];
  need(
    tool?.function.name === "bash" &&
      !more.length &&
      tool.function.parameters.required.includes("description"),
    "Pi runs without the pi-hand extension",
  );
  return "Pi loads the pi-hand extension";
}
function command() {
  const code = /Exit code: \d+/u.exec(results())?.[0];
  need(requests.length === 2 && code, "its result did not reach the model");
  need(code === "Exit code: 0", `failed in Bash. ${code}`);
  return "runs, exit code 0";
}
function names() {
  const all = results();
  need(all.includes(name) && all.includes(text), "a name or text was changed");
  return "spaces, quotes and Δ come back intact";
}
async function resume() {
  const before = requests.length;
  const roles = await ask(undefined, (e) =>
    e.type === "response" && e.success && e.command === "get_messages"
      ? e.data.messages.map(({ role }) => role).filter((x) => x !== "system")
      : undefined,
  );
  need(
    roles.join() === "user,assistant,toolResult,assistant",
    `expected 4 messages back, got ${roles.length}`,
  );
  need(requests.length === before, "a message was sent again");
  return "4 messages back, nothing sent again";
}
/** The model omits the first result, as it does in a session. */
async function edit() {
  const entries = (await readFile(session, "utf8")).trim().split("\n");
  const call = entries
    .map(objectJSON)
    .find(({ message }) => field(message, "role") === "assistant");
  fixture.bashCall = {
    description: "Omit an old result",
    command: `pictx exclude ${String(call?.id)}`,
  };
  fixture.repeat = requests.length + 1;
  await ask("Synthetic context edit", ended);
  need(results(-2).includes(text), "the result was missing before the edit");
  need(!results().includes(text), "an omitted result is still sent");
  return "an omitted result is gone from the next request";
}
async function noTools() {
  const before = requests.length;
  fixture.bashCall = undefined;
  await ask("Synthetic check", ended, ["--no-tools", "--no-session"]);
  need(requests.length === before + 1, "Pi did not ask the model once");
  need(!offered().length, `${offered().length} offered with --no-tools`);
  return "none offered with --no-tools";
}

const list = checklist((more) => void process.stdout.write(more), {
  color: process.stdout.isTTY && !monochrome,
  signal,
});
const reinstall = { help: "Reinstall pi-hand." };
const doctor = "Run pi-hand --doctor to check the installation.";
async function all() {
  console.log(`${runtimeInfo()}\n`);
  list.section("Installation");
  await list.check("Runtime", () => runtime);
  await list.check("Pi", pi, reinstall);
  await list.check("Bash", bash, {
    help: "Install Bash, on Windows Git for Windows, or add it to PATH.",
  });
  await list.check("WebAssembly modules", modules, reinstall);
  list.section("Your settings");
  await list.check("Settings file", settings, {
    help: "Correct it. pi-hand config show explains which files apply.",
  });
  list.section("Pi with a stand-in model");
  await list.check("Start", start, { help: doctor });
  const needs = ["Bash", "Start"];
  await list.check("Bash command", command, { needs, help: doctor });
  await list.check("File names", names, { needs: [...needs, "Bash command"] });
  await list.check("Resume", resume, { needs: ["Start"] });
  await list.check("Context editing", edit, {
    needs: [...needs, "Bash command"],
  });
  await list.check("No tools", noTools, { needs: ["Start"] });
  list.section("Screen");
  await list.check("Client", todaysScreen, reinstall);
  await list.check("Client with --wasm", () => wasmScreen(agent), {
    ...reinstall,
    needs: ["WebAssembly modules"],
  });
  process.exitCode = list.end();
}
try {
  await all();
} catch (error) {
  // Interrupted: its exit code is set.
  if (!signal.aborted) {
    throw error;
  }
} finally {
  await server.stop(true);
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
}
