// What the plain pictx page says of one group of edits. Pi counts a token per
// four characters of a message, rounded up; the sizes below are chosen for it.
import { expect, test } from "bun:test";
import { groupLines } from "../src/context/group-lines.ts";
import { discovery } from "../src/context/pictx.ts";
import { kind, readView } from "../src/context/projection.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { api, context } from "./pi-fixture.ts";
import { required } from "./required.ts";

type Messages = NonNullable<Parameters<typeof state>[0]>;
const access = {
  attempts: 0,
  edit: true,
  images: false,
  batches: true,
  automatic: true,
};
// The call is 43 characters with a one-letter description: 11 tokens.
const step = (id: string, tokens: number, isError = false): Messages => [
  {
    ...assistant,
    content: [
      { ...call, id, arguments: { command: "PRIVATE", description: id } },
    ],
  },
  {
    ...result,
    toolCallId: id,
    isError,
    content: [{ type: "text", text: "RAW_".repeat(tokens) }],
  },
];
const lines = (messages: Messages, may = access) =>
  groupLines(readView(state(messages)), may, false);
const command = (first: string, second: string) =>
  `Run alone: pictx tidy ["${first}",["${second}","what still matters"]] · a string omits, a pair summarizes`;

test("a group's numbers are what it frees and what stands behind its first edit", () => {
  // Frees 11 + 1000 and 11 + 500. Behind: failed 11 + 20, "FINAL_MARK" 3,
  // "USER_MARK" 3. The user message before the group is not sent again.
  expect(
    lines([
      user,
      ...step("a", 1000),
      ...step("f", 20, true),
      ...step("b", 500),
      stop,
      user,
    ]),
  ).toEqual([
    "One group that omits all 2 unedited results: ~1522 tokens fewer in every later request, ~37 sent again once",
    command("id-1", "id-5"),
  ]);
});
test("a group can send more again than it frees, and the line shows it", () => {
  // Frees 12 + 12. Behind: failed 11 + 5000, 3 and 3.
  const [effect] = lines([
    user,
    ...step("a", 1),
    ...step("f", 5000, true),
    ...step("b", 1),
    stop,
    user,
  ]);
  expect(effect).toEndWith(
    ": ~24 tokens fewer in every later request, ~5017 sent again once",
  );
});
test("a reply that stays counts, with the note in place of its output", () => {
  const [ask, output] = step("a", 1000);
  const { content } = assistant;
  const said = { type: "text" as const, text: "SAID" };
  const beside = {
    ...assistant,
    content: [said, ...content.map((c) => ({ ...c, id: "a" }))],
  };
  expect(ask).toBeDefined();
  // Frees 1000 - 6 and 11 + 500. Behind the reply: the note 6, 3 and 3.
  expect(
    lines([user, beside, required(output), ...step("b", 500), stop, user])[0],
  ).toEndWith(
    ": ~1505 tokens fewer in every later request, ~12 sent again once",
  );
});
test("an edited result is neither counted nor offered", () => {
  const manager = state([
    user,
    ...step("a", 1000),
    ...step("b", 200),
    ...step("c", 300),
    stop,
    user,
  ]);
  const { digest } = required(readView(manager).pairs.get("id-1"));
  const data = {
    v: 1,
    id: "id-1",
    digest,
    action: "exclude",
    origin: "model",
    authorization: "automatic",
  };
  manager.append({ type: "custom", customType: kind, data });
  expect(groupLines(readView(manager), access, false)).toEqual([
    "One group that omits all 2 unedited results: ~522 tokens fewer in every later request, ~6 sent again once",
    command("id-3", "id-5"),
  ]);
  // After a compaction, what is sent again is unknown, as in pictx impact.
  expect(groupLines(readView(manager), access, true)[0]).toEndWith(
    "~522 tokens fewer in every later request, ? sent again once",
  );
});
test("with several pages the numbers cover this page only, and the line says so", () => {
  const steps = ["a", "b", "c", "d", "e", "f", "g"].flatMap((id) =>
    step(id, 100),
  );
  // Six of the seven, 111 each; the seventh stands behind them.
  expect(lines([user, ...steps, stop, user])).toEqual([
    "One group that omits the 6 unedited results on this page only: ~666 tokens fewer in every later request, ~117 sent again once",
    command("id-1", "id-3"),
  ]);
});
test("no lines without model edits, without groups or with fewer than two results", () => {
  const two = [user, ...step("a", 100), ...step("b", 100), stop, user];
  expect(lines(two)).toHaveLength(2);
  expect(lines(two, { ...access, edit: false })).toEqual([]);
  expect(lines(two, { ...access, batches: false })).toEqual([]);
  expect(lines([user, ...step("a", 100), stop, user])).toEqual([]);
  expect(lines([user])).toEqual([]);
});
test("only the plain page has the lines, between its list and the locked results", async () => {
  const manager = state([
    user,
    ...step("a", 100),
    ...step("b", 100),
    ...step("f", 2000, true),
    stop,
    user,
  ]);
  const ctx = context({
    sessionManager: manager,
    isProjectTrusted: () => true,
    model: {},
  });
  const show = async (text: string, may = access) => {
    const run = discovery(
      api({ getActiveTools: () => ["bash"], getSettings: () => ({}) }),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      () => may,
    );
    return required((await run(text, "call", ctx)).content[0]).text;
  };
  const text = await show("pictx");
  const marks = ["id-3 original", "One group that", "Run alone:", "Locked,"];
  const places = marks.map((mark) => text.indexOf(mark));
  expect(places).not.toContain(-1);
  expect(places).toEqual(places.toSorted((a, b) => a - b));
  expect(text).not.toMatch(/RAW_|PRIVATE/);
  for (const other of ["pictx list", "pictx find a"]) {
    expect(await show(other)).not.toContain("One group");
  }
  const readonly = await show("pictx", { ...access, edit: false });
  expect(readonly).not.toMatch(/One group|tidy/);
});
