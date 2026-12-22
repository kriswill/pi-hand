import { labeledReceipt } from "../src/intent.ts";
import {
  state,
  user,
  stop,
  assistant,
  result as output,
  call,
} from "./context-fixture.ts";
import { readView } from "../src/context/projection.ts";
import { required } from "./required.ts";
import { test, expect } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { canDraft, draft } from "../src/context/summary-draft.ts";
import { pairSource } from "../src/context/browser.ts";
import { readSnapshot } from "../src/context/inspector.ts";
import { pickContext } from "../src/context/picker.ts";
import { context } from "./pi-fixture.ts";
import { Inspector } from "../tui/inspector.ts";
import { InspectorModel, bookmark } from "../tui/inspector-model.ts";
import { snapshot } from "../src/context/picker.ts";
import { fixture } from "./session-fixture.ts";

test("inspector pairs calls with output and resolves identical titles by snapshot index", async () => {
  const pairs = Array.from({ length: 10 }, (_, i) => [
    {
      ...assistant,
      content: [
        {
          ...call,
          id: String(i),
          arguments: { command: "echo hi", description: "Repeat" },
        },
      ],
    },
    {
      ...output,
      toolCallId: String(i),
      content: [{ type: "text" as const, text: "a".repeat((i + 1) * 1024) }],
    },
  ]).flat();
  const view = readView(state([user, ...pairs, stop, user, stop]));
  const ctx = context({
    ui: {
      select: async (_, options) => {
        const { entries } = required(readSnapshot(options));
        const index = entries.findIndex((entry) => entry.bytes === 2048);
        expect(index).toBeGreaterThan(0);
        expect(entries.filter((entry) => entry.role === "Bash")).toHaveLength(
          10,
        );
        return `e:${index}`;
      },
      editor: async () => "Keep the outcome",
    },
  });
  const result = await pickContext(
    ctx,
    view,
    () => true,
    "test",
    () => {},
  );
  expect(result).toBe(
    `summarize ${required([...view.pairs.values()][1]).id} Keep the outcome`,
  );
});

test("large previews page without changing selection", () => {
  const { client } = fixture();
  const view = readView(
    state([{ ...user, content: `FIRST\n${"猫".repeat(20_000)}\nLAST` }]),
  );
  const model = new InspectorModel(
    snapshot(context(), view, "test"),
    bookmark("test"),
  );
  const picker = new Inspector(client.ui, model, () => {
    throw Error("Unexpected submit");
  });
  const screen = () => {
    const rows = picker.render(42);
    expect(rows.length).toBeLessThanOrEqual(client.ui.terminal.rows);
    expect(rows.every((line) => visibleWidth(line) <= 42)).toBe(true);
    return rows.map(plain).join("\n");
  };
  screen();
  picker.handleInput("\r");
  expect(screen()).toContain("FIRST");
  picker.handleInput("\u001b[6~");
  expect(screen()).not.toContain("FIRST");
  picker.handleInput?.("\u001b[F");
  expect(screen()).toContain("LAST");
  picker.handleInput?.("\u001b[H");
  expect(screen()).toContain("FIRST");
});

test("private operator results and the latest turn have only local, read-only previews", async () => {
  const view = readView(
    state([
      user,
      stop,
      {
        role: "bashExecution",
        command: "echo MARK",
        output: "MARK",
        timestamp: 1,
        excludeFromContext: true,
        exitCode: 0,
        cancelled: false,
        truncated: false,
      },
    ]),
  );
  const ctx = context({
    ui: {
      select: async (_, options) => {
        const { entries } = required(readSnapshot(options));
        expect(entries).toHaveLength(3);
        expect(entries.every((e) => !e.actions)).toBe(true);
        expect(entries[0]?.body).toContain("!! echo MARK");
        return "s:0";
      },
    },
  });
  expect(
    await pickContext(
      ctx,
      view,
      () => true,
      "test",
      () => {},
    ),
  ).toBeUndefined();
});

test("draft input contains the displayed pair, never hidden control sequences or surrounding conversation", () => {
  const view = readView(
    state([
      user,
      assistant,
      {
        ...output,
        content: [
          { type: "text", text: "HELLO\u001b]0;INVISIBLE\u0007\nRESULT" },
        ],
      },
      stop,
      user,
      stop,
    ]),
  );
  const pair = required([...view.pairs.values()][0]);
  expect(pairSource(view, pair)).toBe(
    "Command\necho 1\n\nOutput\nHELLO\nRESULT",
  );
});

for (const change of ["trust", "session", "model", "cancel"]) {
  test(`summary approval cannot survive a change to ${change}`, async () => {
    const registry = context().modelRegistry;
    const model = required(
      registry.getAll().find((m) => m.api !== "pi-virtual"),
    );
    let valid = true,
      trusted = true,
      approved = false,
      attempted = false;
    const ctx = context({
      model,
      modelRegistry: registry,
      isProjectTrusted: () => trusted,
      ui: {
        confirm: async () => {
          approved = true;
          if (change === "session") {
            valid = false;
          }
          if (change === "trust") {
            trusted = false;
          }
          if (change === "model") {
            ctx.model = undefined;
          }
          return change !== "cancel";
        },
      },
    });
    registry.streamSimple = () => {
      attempted = true;
      throw Error("unexpected request");
    };
    expect(canDraft(ctx, "A".repeat(65_537))).toBe(false);
    expect(
      await draft(
        ctx,
        "SYNTHETIC",
        () => valid,
        async () => undefined,
        () => {},
      ),
    ).toBeUndefined();
    expect(approved).toBe(true);
    expect(attempted).toBe(false);
  });
}

test("summary approval counts just the selected command and actual output, not its purpose receipt", async () => {
  const description = "Check whether QZ791 was retired";
  const command = "true";
  const receipt = labeledReceipt(
    "",
    description,
    "Exit code: 0 · 0.01s",
    false,
  );
  function source(sample: { body: string; details?: typeof receipt.details }) {
    const view = readView(
      state([
        user,
        {
          ...assistant,
          content: [{ ...call, arguments: { command, description } }],
        },
        {
          ...output,
          details: sample.details,
          content: [{ type: "text", text: sample.body }],
        },
        stop,
        user,
      ]),
    );
    return required(pairSource(view, required(view.pairs.get("id-1"))));
  }
  const silent = source(receipt);
  expect(silent).toBe("Command\ntrue\n\nOutput\n");
  expect(source({ body: receipt.body })).toBe(silent + receipt.body);
  expect(
    source(labeledReceipt(receipt.body, description, "Exit code: 0", false)),
  ).toBe(silent + receipt.body);
  const registry = context().modelRegistry;
  const model = required(registry.getAll().find((m) => m.api !== "pi-virtual"));
  let detail = "";
  const ctx = context({
    model,
    modelRegistry: registry,
    isProjectTrusted: () => true,
    ui: {
      confirm: async (_, message) => {
        detail = message;
        return false;
      },
    },
  });
  await draft(
    ctx,
    silent,
    () => true,
    async () => undefined,
    () => {},
  );
  expect(detail).toContain(
    `${Buffer.byteLength(silent)} bytes including headings`,
  );
  expect(detail).not.toContain("QZ791");
});
