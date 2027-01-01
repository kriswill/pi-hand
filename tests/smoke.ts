import { messageText } from "./fixture.ts";
import { field, objectJSON } from "../src/values.ts";
import { required } from "./required.ts";
// Exercise the installed Pi CLI and its actual serialized request, not a mock ExtensionAPI.
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { headTail } from "../src/head-tail.ts";
import { PREAMBLE } from "../src/profile.ts";

import { configure, fixture, pi, requests, server } from "./fixture.ts";
import type { BashCall } from "./fixture.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-")));
const agent = join(home, "agent");
const cwd = join(home, "project");
async function run(...args: Array<string>) {
  const cmd = Bun.spawn([required(pi), ...args], {
    cwd,
    env: {
      HOME: home,
      TMPDIR: home,
      PATH: process.env.PATH,
      PI_CODING_AGENT_DIR: agent,
      PI_OFFLINE: "1",
    },
    stdout: "pipe",
    stderr: "pipe",
    stdin: "ignore",
    timeout: 15_000,
  });
  const [code, out, err] = await Promise.all([
    cmd.exited,
    new Response(cmd.stdout).text(),
    new Response(cmd.stderr).text(),
  ]);
  assert.equal(code, 0, `${out}\n${err}`.slice(0, 500));
  return out;
}
async function probe(...args: Array<string>) {
  requests.length = 0;
  const out = await run(
    "--approve",
    "--no-session",
    "--no-mcp",
    "--provider",
    "localtest",
    "--model",
    "fixture",
    "--append-system-prompt",
    "APPEND_MARK",
    ...args,
    "-p",
    "hello",
  );
  assert.match(out, /OK/);
  assert.equal(requests.length, fixture.bashCall ? 2 : 1);
  const body = required(requests[0]);
  const prompt = body.messages
    .filter((m) => ["system", "developer"].includes(m.role))
    .map((m) => m.content)
    .join("\n");
  assert.ok(prompt.includes("PROJECT_MARK"), "missing AGENTS.md");
  assert.ok(prompt.includes("APPEND_MARK"), "missing appended prompt");
  return { prompt, tools: body.tools?.map((t) => t.function.name) ?? [] };
}
function toolText() {
  const results = required(requests[1]).messages.filter(
    (m) => m.role === "tool",
  );
  assert.equal(results.length, 1);
  return messageText(required(results[0]));
}

async function handCall(root: string, args: BashCall) {
  fixture.bashCall = args;
  const profile = await probe(
    "--no-extensions",
    "--tools",
    "bash",
    "-e",
    root,
    "--hand",
  );
  fixture.bashCall = undefined;
  assert.ok(profile.prompt.includes(PREAMBLE));
  assert.deepEqual(profile.tools, ["bash"]);
  return toolText();
}

async function feedbackProbe(root: string, enabled: boolean) {
  const session = join(home, `feedback-${enabled}.jsonl`);
  requests.length = 0;
  fixture.bashCall = {
    command: "printf RESULT_MARK",
    description: "Show a sample marker",
  };
  fixture.repeat = 2;
  fixture.usage = true;
  await run(
    "--no-extensions",
    "--no-mcp",
    "--tools",
    "bash",
    "-e",
    root,
    "--hand",
    ...(enabled ? ["--hand-feedback"] : []),
    "--provider",
    "localtest",
    "--model",
    "fixture",
    "--session",
    session,
    "-p",
    "USER_MARK",
  );
  fixture.bashCall = undefined;
  fixture.repeat = undefined;
  fixture.usage = false;
  const history = await readFile(session, "utf8");
  assert.ok(history.includes("RESULT_MARK"));
  // The line for the model stands beside the output, not in it.
  for (const line of history.trim().split("\n")) {
    const message = field(objectJSON(line), "message");
    const content = JSON.stringify(field(message, "content") ?? "");
    assert.ok(!content.includes("[pi-hand: context"));
  }
  assert.equal(requests.length, 3);
  return compareFeedback(enabled);
}

function compareFeedback(enabled: boolean) {
  const note = /\n\n\[pi-hand: context ~(\d+)\/100000 tokens\]$/;
  const overhead: Array<number> = [];
  const comparable = requests.map(({ messages, tools }, i) => {
    const original = JSON.stringify(messages);
    if (i) {
      // All of it, with the lines that it had.
      const previous = JSON.stringify(required(requests[i - 1]).messages);
      assert.ok(
        original.startsWith(previous.slice(0, -1)),
        `request ${i + 1} changed the earlier serialized prefix`,
      );
    }
    const last = required(messages.at(-1));
    assert.equal(
      original.split("[pi-hand: context").length - 1,
      enabled ? i : 0,
    );
    if (enabled && i > 0) {
      assert.equal(last.role, "tool");
      assert.match(last.content, note);
      assert.ok(Number(required(last.content.match(note))[1]) >= 112);
    }
    const stripped = messages.map((m) =>
      m.role === "tool" ? { ...m, content: m.content.replace(note, "") } : m,
    );
    overhead.push(
      Buffer.byteLength(original) - Buffer.byteLength(JSON.stringify(stripped)),
    );
    if (i) {
      assert.deepEqual(
        stripped.slice(0, required(requests[0]).messages.length),
        required(requests[0]).messages,
      );
    }
    return objectJSON(
      JSON.stringify({ messages: stripped, tools }).replaceAll(
        /Exit code: 0 · [\d.]+s/g,
        "Exit code: 0",
      ),
    );
  });
  // One line for each result, and it stays.
  assert.ok(overhead.every((n, i) => n <= 70 * i));
  console.log(
    `Feedback ${enabled ? "on" : "off"}: added JSON bytes per request: ${overhead.join(", ")}`,
  );
  return comparable;
}

async function probeBash(
  root: string,
  log: string,
  exit: number,
  stockTail?: string,
) {
  await writeFile(join(cwd, "fixture.log"), log);
  const command = `cat fixture.log; exit ${exit}`;
  if (stockTail) {
    fixture.bashCall = { command };
    await probe("--no-extensions", "--tools", "bash");
    fixture.bashCall = undefined;
    const text = toolText();
    const marker = text.indexOf("\n\n[Showing ");
    assert.ok(marker > 0, `missing truncation notice: ${text.slice(-250)}`);
    assert.ok(
      text.slice(0, marker) === stockTail,
      `unexpected tail: ${marker} characters`,
    );
    const notice = text.slice(marker);
    const path = notice.match(/Full output: (.+)\]/)?.[1];
    assert.ok(path && path.startsWith(`${home}/`), notice);
    assert.ok(
      (await readFile(path, "utf8")) === log,
      "incomplete overflow file",
    );
    assert.equal(notice.includes("Command exited with code"), exit !== 0);
    if (exit) {
      assert.ok(notice.endsWith(`Command exited with code ${exit}`));
    }
    console.log(
      `stock: ${log.length} -> ${marker} + ${notice.length} chars, exit ${exit}`,
    );
  }
  const text = await handCall(root, {
    command,
    description: "Print synthetic log",
  });
  const output = headTail(log);
  assert.ok(
    text.startsWith(output + "\n\n"),
    `unexpected output: ${text.slice(0, 120)}`,
  );
  const footer = text.slice(output.length);
  const end = output !== log ? " · truncated" : "";
  const status = `"Print synthetic log" · Exit code: ${exit} · [0-9.]+s${end}$`;
  assert.match(footer, new RegExp(status));
  const file = footer.match(/Full output: (.+)/)?.[1];
  if (output !== log) {
    assert.ok(file && file.startsWith(`${home}/`));
    assert.ok((await readFile(file, "utf8")) === log);
  } else {
    assert.equal(file, undefined);
  }
  console.log(
    `hand: ${Buffer.byteLength(log)} bytes -> ${Array.from(output).length} points, exit ${exit}`,
  );
}
try {
  await mkdir(agent);
  await mkdir(cwd);
  await writeFile(join(cwd, "AGENTS.md"), "PROJECT_MARK");
  await configure(agent);
  const root = process.env.PI_HAND_TEST_PACKAGE ?? join(import.meta.dir, "..");
  await run("install", "-l", root);
  const ordinary = await probe();
  assert.ok(
    ordinary.tools.includes("read") && !ordinary.prompt.includes(PREAMBLE),
  );
  const hand = await probe("--hand");
  assert.deepEqual(hand.tools, ["bash"]);
  assert.match(hand.prompt, /running in Pi with the pi-hand profile/);
  assert.ok(hand.prompt.includes(PREAMBLE), "missing profile preamble");
  const explicit = await probe(
    "--hand",
    "--tools",
    "read",
    "--system-prompt",
    "OPERATOR_MARK",
  );
  assert.deepEqual(explicit.tools, []);
  assert.ok(
    explicit.prompt.includes("OPERATOR_MARK") &&
      !explicit.prompt.includes(PREAMBLE),
  );
  await run("remove", "-l", root, "--approve");
  await probe("--no-extensions", "--tools", "bash");
  const stock = required(requests[0]).tools;
  await probe("--no-extensions", "--tools", "bash", "-e", root);
  assert.deepEqual(required(requests[0]).tools, stock);
  await probe(
    "--no-extensions",
    "--tools",
    "bash",
    "-e",
    root,
    "--hand-ui",
    "on",
  );
  assert.deepEqual(required(requests[0]).tools, stock);
  const dev = await probe(
    "--no-extensions",
    "--tools",
    "bash",
    "-e",
    root,
    "--hand",
  );
  assert.deepEqual(dev.tools, ["bash"]);
  assert.ok(dev.prompt.includes(PREAMBLE));
  assert.ok(
    required(
      required(required(requests[0]).tools)[0],
    ).function.parameters.required.includes("description"),
  );
  const handTools = required(requests[0]).tools;
  assert.doesNotMatch(JSON.stringify(handTools), /sessionTitle/);
  const forced = await probe(
    "--no-extensions",
    "--tools",
    "bash",
    "-e",
    root,
    "--hand",
    "--hand-ui",
    "on",
  );
  assert.ok(forced.prompt.includes(PREAMBLE));
  assert.deepEqual(required(requests[0]).tools, handTools);
  const control = await feedbackProbe(root, false);
  assert.deepEqual(await feedbackProbe(root, true), control);
  fixture.bashCall = { command: "printf INERT_MARK" };
  await probe(
    "--no-extensions",
    "--tools",
    "bash",
    "-e",
    root,
    "--hand-feedback",
  );
  assert.equal(toolText(), "INERT_MARK");
  fixture.bashCall = undefined;
  const custom = join(cwd, "custom-bash.ts");
  await writeFile(
    custom,
    `
    import { Type } from 'typebox';
    export default function customBash(pi) {
      pi.registerTool({
        name: 'bash', label: 'Custom Bash', description: 'CUSTOM_BASH_MARK',
        parameters: Type.Object({ command: Type.String() }),
        async execute() { return { content: [{ type: 'text', text: 'CUSTOM_RESULT' }] }; },
      });
    }
  `,
  );
  fixture.bashCall = { command: "printf stock" };
  const thirdParty = await probe(
    "--no-extensions",
    "--tools",
    "bash",
    "-e",
    custom,
    "-e",
    root,
    "--hand",
    "--hand-feedback",
  );
  fixture.bashCall = undefined;
  assert.ok(thirdParty.prompt.includes(PREAMBLE));
  assert.deepEqual(thirdParty.tools, ["bash"]);
  assert.equal(toolText(), "CUSTOM_RESULT");
  const long = `BEGIN_MARK${"x".repeat(60_000)}END_MARK`;
  await probeBash(root, long, 7, long.slice(-51_200));
  const lines = `BEGIN_MARK\n${"row\n".repeat(2200)}END_MARK`;
  await probeBash(root, lines, 0, lines.split("\n").slice(-2000).join("\n"));
  await probeBash(root, `BEGIN_MARK${"🐈猫".repeat(45_000)}END_MARK`, 0);
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      shellCommandPrefix: "printf x >> invocations; export FIXTURE_MARK=prefix",
    }),
  );
  const short = await handCall(root, {
    description: "Check shell settings",
    command: 'printf "%s:%s" "$FIXTURE_MARK" "$PI_MODEL" >&2',
  });
  assert.match(
    short,
    /^prefix:fixture\n\n"Check shell settings" · Exit code: 0/,
  );
  const timeout = await handCall(root, {
    description: "Exercise timeout",
    command: "printf ready; sleep 5",
    timeout: 0.2,
  });
  assert.match(
    timeout,
    /^ready\n\n"Exercise timeout" · Command timed out after 0.2 seconds/,
  );
  await handCall(root, { command: "printf invalid" });
  await handCall(root, {
    description: "Invalid timeout",
    command: "printf invalid",
    timeout: 3601,
  });
  assert.equal(await readFile(join(cwd, "invocations"), "utf8"), "xx");
  console.log(
    "Pi CLI: local install, defaults, --hand, constraints, removal and one-shot loading passed.",
  );
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
