// A scripted Pi that misbehaves as FAKE_PI says. Started by native-failures.ts.
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, writeSync } from "node:fs";
import { objectJSON } from "../src/values.ts";
import type { JsonObject } from "../src/values.ts";

const mode = process.env.FAKE_PI ?? "";
function log(line: string) {
  appendFileSync(process.env.FAKE_LOG ?? "", `${line}\n`);
}
function send(...records: Array<JsonObject>) {
  process.stdout.write(records.map((r) => `${JSON.stringify(r)}\n`).join(""));
}
// The ID of the command that Pi is answering.
let id = "";
function reply(command: string, data: JsonObject) {
  send({ type: "response", id, command, success: true, data });
}
const messages: Array<JsonObject> = [];
function say(text: string) {
  const message = { role: "assistant", content: [{ type: "text", text }] };
  messages.push(message);
  send({ type: "message_end", message });
}
function crash() {
  writeSync(2, "line one\nBoom \u001b]0;evil\u0007 stack\n");
  process.exit(3);
}
const prompts: Record<string, () => void> = {
  refuse() {
    send({
      type: "response",
      id,
      command: "prompt",
      success: false,
      error: "No API key",
    });
  },
  picture() {
    reply("prompt", { disposition: "started" });
    const data = readFileSync(process.env.FAKE_PICTURE ?? "", "base64");
    for (const content of [
      [{ type: "image", data, mimeType: "image/png" }],
      [{ type: "image", data: "AAAA", mimeType: "image/png" }],
    ]) {
      send({ type: "message_end", message: { role: "user", content } });
    }
    send({ type: "agent_settled", aborted: false });
  },
  handled() {
    reply("prompt", { disposition: "handled" });
    say("TOOK IT");
  },
  crash,
  "crash with output kept": crash,
  malformed() {
    process.stdout.write("not json\n");
  },
  flood() {
    send(...Array.from({ length: 20_000 }, () => ({ type: "turn_start" })));
    say("AFTER FLOOD");
  },
};
// Reads nothing more, so a long prompt fills the pipe.
function hang(): never {
  for (;;) {
    Bun.sleepSync(1000);
  }
}
function answer(command: JsonObject) {
  log(String(command.type));
  id = String(command.id);
  switch (command.type) {
    case "get_state":
      return reply("get_state", { sessionId: "s" });
    case "get_messages":
      reply("get_messages", { messages });
      return messages.length || mode === "login" ? undefined : say("READY");
    case "get_commands":
      reply("get_commands", { commands: [] });
      return mode === "hung" ? hang() : undefined;
    case "prompt":
      return prompts[mode]?.();
    default:
      return undefined;
  }
}

if (process.argv[2] === "auth") {
  // Reads no keys, so Ctrl+C is a signal. It ends this process, not the client.
  log(`auth ${process.pid}`);
  process.stdout.write("PI SIGNS IN\n");
  await Bun.sleep(60_000);
}
log(`pid ${process.pid}`);
if (mode.endsWith("output kept")) {
  const kept = spawn("sleep", ["30"], {
    detached: true,
    stdio: ["ignore", "inherit", "inherit"],
  });
  kept.unref();
  log(`kept ${kept.pid}`);
}
if (mode === "chatter") {
  let lines = 0;
  setInterval(() => say(`line ${++lines}`), 15);
}
process.on("SIGTERM", () => {
  log("SIGTERM");
  if (mode !== "asked twice") {
    process.exit(0);
  }
});
for await (const line of console) {
  // Bun ends its input with an empty line.
  if (line) {
    answer(objectJSON(line));
  }
}
log("eof");
if (mode === "stubborn" || mode === "asked twice") {
  await Bun.sleep(60_000);
}
// Its signal handler would keep it alive.
process.exit(0);
