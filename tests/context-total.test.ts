// Pi's total does not know an edit until it has reported the next request.
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { expect, test } from "bun:test";
import { readSnapshot } from "../src/context/inspector.ts";
import { snapshot } from "../src/context/picker.ts";
import { imageTarget } from "../src/context/image-edit.ts";
import { kind, readView } from "../src/context/projection.ts";
import { bookmark, InspectorModel } from "../tui/inspector-model.ts";
import { InspectorView } from "../tui/inspector-view.ts";
import { assistant, result, state, stop, user } from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { required } from "./required.ts";

const big = "word ".repeat(8000);
const usage = {
  ...stop.usage,
  input: 20_000,
  totalTokens: 20_000,
};
const reply = { ...stop, usage };
const failed = { ...stop, stopReason: "error" as const };
function session(first: Parameters<typeof state>[0] = [user]) {
  const s = state([
    ...first,
    assistant,
    { ...result, content: [{ type: "text", text: big }] },
    reply,
    user,
    reply,
  ]);
  const save = (data: unknown) =>
    s.append({ type: "custom", customType: kind, data });
  // Pi's own record of a reply that it gave up on.
  const fail = () => {
    s.append({ type: "message", message: failed });
    const targetId = required(s.getLeafId());
    s.append({ type: "context_edit", targetId, replacement: null });
  };
  const pair = () => required([...readView(s).pairs.values()][0]);
  const decide = (action: string) => {
    const { id, digest } = pair();
    save({ v: 1, id, digest, action });
  };
  const read = (tokens: number | null = 20_000) => {
    const { entries, ...header } = snapshot(
      context({
        sessionManager: s,
        getContextUsage: () => ({
          tokens,
          contextWindow: 200_000,
          percent: tokens && 10,
        }),
      }),
      readView(s),
      "t",
    );
    // As the client receives it.
    return required(
      readSnapshot([header, ...entries].map((e) => JSON.stringify(e))),
    );
  };
  const header = (width: number, tokens?: number | null) =>
    plain(
      new InspectorView().render(
        new InspectorModel(read(tokens), bookmark("t")),
        width,
        24,
      )[1] ?? "",
    );
  return { ...s, save, fail, decide, read, header };
}

test("an edit and its undo each show what Pi has not counted", () => {
  const s = session();
  expect(s.read().uncounted).toBeUndefined();
  s.decide("exclude");
  const saved = required(s.read().uncounted);
  expect(saved).toBeLessThan(-10_000);
  const less = "~20,000 −" + (-saved).toLocaleString("en-US");
  expect(s.header(108)).toContain(`Pi estimate ${less} / 200,000 · 1 edit`);
  expect(s.header(80)).toContain(less);
  // The next reply reports a request without the result.
  s.append({ type: "message", message: user });
  s.append({ type: "message", message: reply });
  expect(s.read().uncounted).toBeUndefined();
  expect(s.header(108)).toContain("~20,000 / 200,000 · 1 edit");
  s.decide("restore");
  expect(s.read().uncounted).toBe(-saved);
  expect(s.header(108)).toContain("~20,000 +");
  expect(s.header(108)).toContain("0 edits");
});
test("nothing is said when nothing is known", () => {
  // Pi's own total is unknown.
  const s = session();
  s.decide("exclude");
  expect(s.header(108, null)).toContain("Usage unknown · 1 edit");
  expect(s.read(null).uncounted).toBeUndefined();
  // Older images can leave the requests without an edit.
  const pictures = session([{ role: "user", content: [pixel], timestamp: 1 }]);
  const image = required(
    readView(pictures).rows.find(({ message }) => message.role === "user"),
  );
  pictures.save(imageTarget(image, 0, true));
  pictures.decide("exclude");
  expect(pictures.read().uncounted).toBeUndefined();
});
test("after a reply that failed for good, Pi's total has none of the edits", () => {
  const s = session();
  s.decide("exclude");
  const all = required(s.read().uncounted);
  s.append({ type: "message", message: user });
  s.append({ type: "message", message: reply });
  expect(s.read().uncounted).toBeUndefined();
  // Pi retries by taking the failed reply out, and counts again from there.
  s.append({ type: "message", message: user });
  s.fail();
  const less = "~20,000 −" + (-all).toLocaleString("en-US");
  expect(s.header(108)).toContain(`${less} / 200,000 · 1 edit`);
  s.decide("restore");
  expect(s.read().uncounted).toBeUndefined();
  expect(s.header(108)).toContain("~20,000 / 200,000 · 0 edits");
  // The next good reply starts a known total again.
  s.append({ type: "message", message: reply });
  s.decide("exclude");
  expect(s.read().uncounted).toBe(all);
});
