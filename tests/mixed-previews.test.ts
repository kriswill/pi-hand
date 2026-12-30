// What the Studio and the counters say of a command beside text and reasoning.
import { expect, test } from "bun:test";
import { editDetail, impact } from "../src/context/impact.ts";
import { inventoryStats } from "../src/context/monitor.ts";
import { snapshot } from "../src/context/picker.ts";
import {
  kind,
  omittedOutput,
  project,
  readView,
} from "../src/context/projection.ts";
import { form } from "../tui/inspector-hints.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { required } from "./required.ts";

const size = (n: number) => `~${n.toLocaleString("en-US")}`;
const thinking = {
  type: "thinking" as const,
  thinking: "WHY ".repeat(40),
  thinkingSignature: "SIGNED",
};
const text = { type: "text" as const, text: "Let me look. ".repeat(40) };
const output = { ...result, content: [{ ...text, text: "RAW ".repeat(400) }] };
for (const [place, content] of [
  ["first", [call, text]],
  ["last", [thinking, text, call]],
  ["between", [thinking, call, text]],
] as const) {
  test(`an omission with the call ${place} keeps the reply and counts it`, () => {
    const reply = { ...assistant, content: [...content] };
    const manager = state([user, reply, output, stop, user]);
    const view = readView(manager);
    const pair = required(view.pairs.get("id-1"));
    const omit = { v: 1, id: pair.id, digest: pair.digest } as const;
    const detail = editDetail(view, pair, { ...omit, action: "exclude" });
    expect(detail).toContain("The reply stays, with its command.");
    expect(detail).not.toContain("neither");
    manager.append({
      type: "custom",
      customType: kind,
      data: { ...omit, action: "exclude" },
    });
    const after = readView(manager);
    const raw = after.rows.map((r) => r.message);
    const sent = required(project(after, raw)).messages;
    expect(sent).toHaveLength(raw.length);
    expect(JSON.stringify(sent[1])).toBe(JSON.stringify(reply));
    expect(sent[2]).toEqual({
      ...output,
      content: [{ type: "text", text: omittedOutput }],
    });
    const entry = required(
      snapshot(context(), after, "t").entries.find((e) => e.id === pair.id),
    );
    const { tokens = 0, originalTokens = 0 } = entry;

    expect(detail).toContain(
      `Reply + result: ${size(originalTokens)} → ${size(tokens)} tokens`,
    );
    expect(tokens).toBeGreaterThan(100);
    expect(impact(after, pair, false)).toContain(`pair ~${tokens},`);
    expect(inventoryStats(after).removed).toBe(originalTokens - tokens);
    expect(entry.command).toBe("echo 1");
    expect(entry.actions).toBe("r");
    expect(form(entry)).toBe("Output omitted · reply stays");
  });
}
