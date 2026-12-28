// A scripted Pi that misbehaves as FAKE_PI says. Started by native-failures.ts.
import { appendFileSync, writeSync } from "node:fs";
import { objectJSON } from "../src/values.ts";
import type { JsonObject } from "../src/values.ts";

const mode = process.env.FAKE_PI ?? "";
function log(line: string) {
  appendFileSync(process.env.FAKE_LOG ?? "", `${line}\n`);
}
function send(...records: Array<JsonObject>) {
  process.stdout.write(records.map((r) => `${JSON.stringify(r)}\n`).join(""));
}
function reply(command: string, data: JsonObject) {
  send({ type: "response", command, success: true, data });
}
function say(text: string) {
  send({
    type: "message_end",
    message: { role: "assistant", content: [{ type: "text", text }] },
  });
}
const prompts: Record<string, () => void> = {
  refuse() {
    send({
      type: "response",
      command: "prompt",
      success: false,
      error: "No API key",
    });
  },
  handled() {
    reply("prompt", { disposition: "handled" });
    say("TOOK IT");
  },
  crash() {
    writeSync(2, "line one\nBoom \u001b]0;evil\u0007 stack\n");
    process.exit(3);
  },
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
  switch (command.type) {
    case "get_state":
      return reply("get_state", { sessionId: "s" });
    case "get_messages":
      reply("get_messages", { messages: [] });
      say("READY");
      return mode === "hung" ? hang() : undefined;
    case "prompt":
      return prompts[mode]?.();
    default:
      return undefined;
  }
}

log(`pid ${process.pid}`);
process.on("SIGTERM", () => {
  log("SIGTERM");
  process.exit(0);
});
for await (const line of console) {
  // Bun ends its input with an empty line.
  if (line) {
    answer(objectJSON(line));
  }
}
log("eof");
if (mode === "stubborn") {
  await Bun.sleep(60_000);
}
// Its signal handler would keep it alive.
process.exit(0);
