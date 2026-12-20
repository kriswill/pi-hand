import { messageText } from "./fixture.ts";
import { field } from "../src/values.ts";
import { required } from "./required.ts";
// A single synthetic turn, not a general RPC client. The host never starts its interactive UI.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import type {
  JsonAgentSessionEvent,
  RpcResponse,
  RpcExtensionUIRequest,
} from "@earendil-works/pi-coding-agent";
import {
  Markdown,
  rgbColor,
  styleText,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { configure, fixture, pi, requests, server } from "./fixture.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "hand-preview-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
const out = process.stdout;
const prompt = "Which checks passed in the sample report?";
const dim = rgbColor(88, 88, 88);
const muted = rgbColor(160, 160, 160);
const tangerine = rgbColor(255, 149, 0);
const green = rgbColor(48, 220, 125);
const color = (fg: typeof dim, text: string) =>
  styleText(text, { fg }, "truecolor");
const messages: Array<{ kind: "prose" | "tool"; text: string }> = [];
let user = "";
let pending = "";
let settled: number | undefined;
let start = 0;
let deltas = 0;
let accepted = false;

function frame(width: number) {
  const rail = color(dim, " │");
  const lines = [
    color(tangerine, "  π   pi-hand") + color(muted, "  ·  local RPC preview"),
    "",
  ];
  for (const [i, line] of wrapTextWithAnsi(user, width - 4).entries()) {
    const content = (i ? "   " : ` ${color(tangerine, "›")} `) + line;
    lines.push(
      styleText(
        content + " ".repeat(Math.max(0, width - visibleWidth(content))),
        { bg: rgbColor(38, 38, 38) },
        "truecolor",
      ),
    );
  }
  const blocks = pending
    ? [...messages, { kind: "prose", text: pending }]
    : messages;
  for (const block of blocks) {
    const rows =
      block.kind === "tool"
        ? [color(muted, block.text)]
        : new Markdown(block.text, 0, 0, getMarkdownTheme()).render(width - 5);
    lines.push(rail);
    rows.forEach((row, i) =>
      lines.push((i ? rail + "  " : color(dim, " ├─ ")) + row),
    );
  }
  const seconds = (((settled ?? performance.now()) - start) / 1000).toFixed(1);
  lines.push(
    rail,
    settled
      ? color(dim, " ╰─ ") +
          color(green, "✓") +
          color(muted, ` Worked for ${seconds}s`)
      : color(tangerine, " ● ") + color(muted, `Working…  ${seconds}s`),
  );
  return lines.join("\n");
}

function display() {
  if (out.isTTY) {
    out.write(
      "\u001b[2J\u001b[H" + frame(Math.max(12, out.columns - 1)) + "\n",
    );
  }
}

type Record = JsonAgentSessionEvent | RpcResponse | RpcExtensionUIRequest;
function isEvent(value: unknown): value is Record {
  return typeof field(value, "type") === "string";
}
function consume(event: Record) {
  if (event.type === "response") {
    accept(event);
  } else if (event.type === "message_end") {
    finishMessage(event.message);
  } else if (!update(event)) {
    return;
  }
  if (user) {
    display();
  }
}
function update(event: Record) {
  switch (event.type) {
    case "extension_ui_request":
      if (event.method !== "setStatus") {
        throw new Error(`Unexpected UI request: ${event.method}`);
      }
      break;
    case "agent_start":
      start = performance.now();
      break;
    case "message_update": {
      const delta = event.assistantMessageEvent;
      if (delta.type === "text_delta") {
        pending += delta.delta;
        deltas++;
      }
      break;
    }
    case "tool_execution_end":
      assert.ok(event.toolName === "bash" && !event.isError);
      messages.push({ kind: "tool", text: "Ran 1 shell command" });
      break;
    case "agent_settled":
      assert.ok(!event.aborted);
      settled = performance.now();
      break;
    default:
      return;
  }
  return true;
}
function accept(event: RpcResponse) {
  if (!event.success) {
    throw new Error(event.error);
  }
  if (event.command === "prompt" && event.id === "demo") {
    accepted = true;
  }
}
function finishMessage(m: Extract<Record, { type: "message_end" }>["message"]) {
  if (m.role !== "user" && m.role !== "assistant") {
    return;
  }
  const text =
    typeof m.content === "string"
      ? m.content
      : m.content.map((p) => (p.type === "text" ? p.text : "")).join("");
  if (m.role === "user") {
    user = text;
  } else {
    assert.ok(
      m.stopReason === "stop" || m.stopReason === "toolUse",
      `Unexpected stop: ${m.stopReason}`,
    );
    pending = "";
    if (text) {
      messages.push({ kind: "prose", text });
    }
  }
}
try {
  await mkdir(agent);
  await mkdir(cwd);
  await configure(agent);
  initTheme("dark");
  fixture.bashCall = {
    description: "Read sample report",
    command: 'printf "PASS editor\\nPASS timeline\\n"',
  };
  fixture.intro = "I’ll read the sample report.";
  fixture.reply =
    "Both checks passed.\n\n- **Editor**: passed\n- **Timeline**: passed\n\nThis is a scripted local turn. Pi ran the command; pi-hand drew the entire conversation.";
  const child = Bun.spawn(
    [
      required(pi),
      "--mode",
      "rpc",
      "--no-extensions",
      "--no-session",
      "--no-mcp",
      "-e",
      join(import.meta.dir, ".."),
      "--hand",
      "--provider",
      "localtest",
      "--model",
      "fixture",
    ],
    {
      cwd,
      env: {
        HOME: home,
        PATH: process.env.PATH,
        TMPDIR: home,
        PI_OFFLINE: "1",
        PI_CODING_AGENT_DIR: agent,
      },
      stdin: "pipe",
      stdout: "pipe",
      stderr: "inherit",
      timeout: 15_000,
    },
  );
  try {
    await child.stdin.write(
      JSON.stringify({ id: "demo", type: "prompt", message: prompt }) + "\n",
    );
    await child.stdin.flush();
    await drain(child);
  } finally {
    if (child.exitCode === null) {
      await child.stdin.end();
    }
    await child.exited;
  }
  assert.equal(child.exitCode, 0);
  assert.ok(accepted && settled && deltas > 0 && user === prompt);
  assert.equal(requests.length, 2);
  assert.match(
    messageText(
      required(required(requests[1]).messages.find((m) => m.role === "tool")),
    ),
    /PASS editor\nPASS timeline/,
  );
  assert.deepEqual(
    messages.map((m) => m.kind),
    ["prose", "tool", "prose"],
  );
  for (const width of [36, 80, 132]) {
    const rows = frame(width).split("\n");
    const content = rows.slice(2 + wrapTextWithAnsi(user, width - 4).length);
    assert.ok(
      content.every((row) => /[│├╰]/.test(row)),
      "unconnected timeline row",
    );
    assert.ok(
      rows.every((row) => visibleWidth(row) <= width),
      `overflow at ${width} columns`,
    );
  }
  if (!out.isTTY) {
    console.log(frame(80));
  }
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}

async function drain(child: Bun.Subprocess<"pipe", "pipe", "inherit">) {
  const decoder = new TextDecoder();
  let buffer = "";
  let closed = false;
  for await (const chunk of child.stdout) {
    const lines = (buffer + decoder.decode(chunk, { stream: true })).split(
      "\n",
    );
    buffer = required(lines.pop());
    consumeLines(lines);
    // Close input once the turn settles, but drain stdout through Pi's final writes.
    if (!closed && settled && accepted) {
      await child.stdin.end();
      closed = true;
    }
  }
}

function consumeLines(lines: Array<string>) {
  for (const line of lines) {
    if (line.trim()) {
      const event: unknown = JSON.parse(line);
      assert.ok(isEvent(event));
      consume(event);
    }
  }
}
