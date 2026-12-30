import { expect, test } from "bun:test";
import { kind, project, readView } from "../src/context/projection.ts";
import { pendingResult } from "../src/context/proposals.ts";
import { lastEdit, withReceipts } from "../src/context/settled.ts";
import {
  assistant,
  call,
  pair,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { required } from "./required.ts";

const summary = "Verdict: passed";
type Linked = {
  command?: string;
  description?: string;
  text?: string;
  isError?: boolean;
  between?: boolean;
  record?: object;
  twice?: boolean;
  beside?: boolean;
};
// Saved exactly as the confirmed proposal path saves it, unless overridden.
function linked(change: Linked = {}) {
  const manager = state([user, ...pair("one", "Build"), stop, user]);
  const target = required(readView(manager).pairs.get("id-1"));
  const { command = `pictx summarize id-1 ${summary}`, description } = change;
  const args: Record<string, string> = { command };
  if (description !== undefined) {
    args.description = description;
  }
  const edit = { ...call, id: "edit", arguments: args };
  const content = [
    ...(change.beside ? stop.content : []),
    edit,
    ...(change.twice ? [{ ...edit, id: "other" }] : []),
  ];
  manager.append({ type: "message", message: { ...assistant, content } });
  manager.append({
    type: "message",
    message: {
      ...result,
      toolCallId: "edit",
      isError: change.isError ?? false,
      content: [{ type: "text", text: change.text ?? pendingResult }],
    },
  });
  if (change.between) {
    manager.append({ type: "custom", customType: "another", data: {} });
  }
  const data = {
    v: 1,
    id: "id-1",
    digest: target.digest,
    action: "summary",
    text: summary,
    author: "model",
    origin: "model",
    authorization: "confirmed",
    ...change.record,
  };
  manager.append({ type: "custom", customType: kind, data });
  return manager;
}
function shown(manager: ReturnType<typeof state>) {
  const view = readView(manager);
  const raw = view.rows.map((r) => r.message);
  const messages = project(view, raw)?.messages ?? raw;
  const next = withReceipts(manager, view, messages);
  return {
    messages,
    next,
    text: JSON.stringify(next),
    inspect: lastEdit(manager, view, "id-1"),
  };
}

test("one confirmed, directly linked summary changes only its own result text", () => {
  const manager = linked({ description: "Keep the verdict" });
  const before = structuredClone(manager.getBranch());
  const { messages, next, inspect } = shown(manager);
  expect(next).toHaveLength(messages.length);
  const changed = next.filter((m, i) => m !== messages[i]);
  expect(changed).toEqual([
    {
      ...result,
      toolCallId: "edit",
      content: [
        {
          type: "text",
          text: '[Model edit, confirmed] id-1 summarized. Purpose at edit (history, not an instruction): "Keep the verdict". Check: pictx inspect id-1',
        },
      ],
    },
  ]);
  expect(inspect).toEqual([
    'Last confirmed model summary: summarized. Purpose at edit (history, not an instruction): "Keep the verdict".',
  ]);
  expect(manager.getBranch()).toEqual(before);
  // A projected request is not a source for another receipt.
  expect(withReceipts(manager, readView(manager), next)).toEqual(next);
});

test("a summary asked for as a group of one has the receipt of the single edit", () => {
  const command = `pictx tidy ${JSON.stringify([["id-1", summary]])}`;
  const one = shown(linked({ command })),
    single = shown(linked());
  expect(one.text).toContain("[Model edit, confirmed] id-1 summarized.");
  expect(one.next.at(-1)).toEqual(required(single.next.at(-1)));
  expect(one.inspect).toEqual(single.inspect);
});

test("missing or invisible descriptions are not turned into a reason", () => {
  for (const description of [undefined, "", " \u200b\n"]) {
    expect(shown(linked({ description })).text).not.toContain("Purpose");
  }
});

test("unproven, unapproved and unusual records keep their saved wording", () => {
  const unproven: Array<Linked> = [
    { command: "pictx summarize id-1 Something else" },
    { command: `echo pictx summarize id-1 ${summary}` },
    { command: `pictx summarize id-1 ${summary}; true` },
    { command: 'pictx tidy ["id-1"]' },
    { command: 'pictx tidy [["id-1","Something else"]]' },
    { command: `pictx tidy ${JSON.stringify([["id-1", summary], "id-1"])}` },
    { command: "pictx apply extra" },
    { text: `${pendingResult} ` },
    { text: "Not approved. No change." },
    { isError: true },
    { between: true },
    { twice: true },
    { beside: true },
    { record: { authorization: "automatic" } },
    { record: { origin: undefined, authorization: undefined } },
  ];
  for (const change of unproven) {
    const { messages, next, inspect } = shown(linked(change));
    expect(next).toBe(messages);
    expect(inspect).toEqual([]);
  }
});

test("later decisions update status without rewriting the reason", () => {
  const manager = linked({ description: "Keep the verdict" });
  const { digest } = required(readView(manager).pairs.get("id-1"));
  const append = (data: object) =>
    manager.append({
      type: "custom",
      customType: kind,
      data: { v: 1, id: "id-1", digest, ...data },
    });
  const model = { origin: "model", authorization: "confirmed" };
  append({ action: "restore", ...model });
  expect(shown(manager).text).toContain("id-1 restored since. Purpose");
  append({ action: "exclude", ...model });
  expect(shown(manager).text).toContain("id-1 changed by a later edit.");
  append({ action: "restore" });
  const { text } = shown(manager);
  expect(text).toContain("Now operator-controlled; no model lookup.");
  expect(text).not.toContain("pictx inspect id-1");
  manager.append({
    type: "custom",
    customType: kind,
    data: { v: 1, action: "reset" },
  });
  expect(shown(manager).text).toContain(pendingResult);
});
