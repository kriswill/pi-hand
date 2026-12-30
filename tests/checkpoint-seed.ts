import assert from "node:assert/strict";
import { checkpointView } from "../dev/checkpoint-replay.ts";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { imageTarget } from "../src/context/image-edit.ts";
import { readView, kind } from "../src/context/projection.ts";
import { assistantMessage } from "./messages.ts";
import { required } from "./required.ts";
import { png } from "./context-rpc.ts";
const text = (text: string) => ({ type: "text" as const, text });
export const step = (t: string) => assistantMessage({ content: [text(t)] });
export function pair(sm: SessionManager, name: string, beside?: string) {
  const id = sm.appendMessage(
    assistantMessage({
      stopReason: "toolUse",
      content: [
        ...(beside ? [text(beside)] : []),
        {
          type: "toolCall",
          id: name,
          name: "bash",
          arguments: {
            command: `echo ${name}_COMMAND`,
            description: `Check ${name}`,
          },
        },
      ],
    }),
  );
  sm.appendMessage({
    role: "toolResult",
    toolCallId: name,
    toolName: "bash",
    content: [text(`${name}_RAW ` + "log ".repeat(50))],
    isError: false,
    timestamp: 1,
  });
  return id;
}
function turn(sm: SessionManager, title: string) {
  const image = sm.appendMessage({
    role: "user",
    content: [
      text(title + "_USER"),
      { type: "image", mimeType: "image/png", data: png },
      text("KEEP_TEXT"),
    ],
    timestamp: 1,
  });
  const omit = pair(sm, title + "_DROP"),
    summary = pair(sm, title + "_BRIEF"),
    evidence = pair(sm, title + "_PROOF");
  sm.appendMessage(step(title + "_DONE"));
  return { omit, summary, image, evidence };
}
export function seed(cwd: string, home: string) {
  const sm = SessionManager.create(cwd, home);
  const early = turn(sm, "EARLY");
  sm.appendMessage({
    role: "bashExecution",
    command: "echo PRIVATE_COMMAND",
    output: "PRIVATE_RESULT",
    excludeFromContext: true,
    exitCode: 0,
    truncated: false,
    cancelled: false,
    timestamp: 1,
  });
  sm.appendMessage(
    assistantMessage({
      content: [
        { type: "thinking", thinking: "HIDDEN_THOUGHT" },
        text("DECISION_A" + "a".repeat(1650)),
      ],
    }),
  );
  const tail = turn(sm, "TAIL");
  sm.appendMessage({ role: "user", content: [text("PIVOT")], timestamp: 1 });
  sm.appendMessage(step("PIVOT_DONE"));
  const view = readView(sm);
  for (const [i, t] of [early, tail].entries()) {
    const target = (id: string) => ({
      id,
      digest: required(view.pairs.get(id)).digest,
    });
    if (!i) {
      sm.appendCustomEntry(kind, {
        ...target(t.omit),
        v: 1,
        action: "exclude",
      });
      sm.appendCustomEntry(kind, {
        ...target(t.summary),
        v: 1,
        action: "summary",
        text: "EARLY_FACT",
      });
    } else {
      sm.appendCustomEntry(kind, {
        v: 3,
        action: "tidy",
        origin: "model",
        authorization: "confirmed",
        targets: [target(t.omit), { ...target(t.summary), text: "TAIL_FACT" }],
      });
    }
    sm.appendCustomEntry(
      kind,
      required(
        imageTarget(required(view.rows.find((r) => r.id === t.image)), 1, true),
      ),
    );
  }
  return { path: required(sm.getSessionFile()), early, tail };
}
export function taggedFixture(
  base: ReturnType<typeof seed>,
  home: string,
  cwd: string,
) {
  const open = (path: string) => SessionManager.open(path, home, cwd);
  const sm = open(base.path);
  const path = required(sm.createBranchedSession(required(sm.getLeafId())));
  const tagged = open(path);
  tagged.appendCompaction(
    "UNRELATED",
    base.tail.image,
    100,
    { handWorking: 1 },
    true,
  );
  const verify = () => {
    const ordinary = readView(open(path));
    assert.equal(ordinary.images.size, 0);
    assert.equal(ordinary.active.size, 0);
  };
  verify();
  assert.equal(checkpointView(open(path).getBranch()).images.size, 1);
  verify();
  return path;
}
