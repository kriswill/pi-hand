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
const effect = (which: string, freed: number, resent: number | "?") =>
  `: omitting the ${which} unedited results of 4.0 KiB or more · ~${freed} tokens fewer in every later request, ${resent === "?" ? "?" : `~${resent}`} sent again once`;
const command = (...ids: Array<string>) =>
  `Run alone: pictx tidy ${JSON.stringify(ids)} · leave out results still needed · ["ID","what still matters"] in place of "ID" keeps facts`;
// 1024 tokens of output are 4 KiB, the smallest result that counts.
const twoThen = (...rest: Messages) =>
  lines([user, ...step("a", 1024), ...step("b", 1024), ...rest, stop, user]);

test("a group that pays says so, with its numbers and all its IDs", () => {
  // Frees 11 + 1500 and 11 + 2000. Behind: failed 11 + 20, "FINAL_MARK" 3,
  // "USER_MARK" 3. What stands before the group is not sent again, and the
  // small result behind it, 11 + 1023, is.
  expect(
    lines([
      user,
      ...step("a", 1500),
      ...step("f", 20, true),
      ...step("s", 1023),
      ...step("b", 2000),
      stop,
      user,
    ]),
  ).toEqual([
    "This group pays" + effect("2", 3522, 1071),
    command("id-7", "id-1"),
  ]);
});
test("exactly equal pays; one token more to send again does not, and gives no command", () => {
  // Frees 2 × (11 + 1024). Behind: failed 11 + its output, 3 and 3.
  expect(twoThen(...step("f", 2053, true))).toEqual([
    "This group pays" + effect("2", 2070, 2070),
    command("id-3", "id-1"),
  ]);
  expect(twoThen(...step("f", 2054, true))).toEqual([
    "This group does not pay yet" + effect("2", 2070, 2071),
  ]);
});
test("a reply that stays counts, with the note in place of its output", () => {
  const beside = {
    ...assistant,
    content: [
      { type: "text" as const, text: "SAID" },
      ...assistant.content.map((c) => ({ ...c, id: "a" })),
    ],
  };
  const output = required(step("a", 1500)[1]);
  // Frees 1500 - 6 and 11 + 1024. Behind the reply: the note 6, 3 and 3.
  expect(lines([user, beside, output, ...step("b", 1024), stop, user])[0]).toBe(
    "This group pays" + effect("2", 2529, 12),
  );
});
const edited = () => {
  const manager = state([
    user,
    ...step("a", 3000),
    ...step("b", 1200),
    ...step("c", 1300),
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
  return manager;
};
test("an edited result is neither counted nor offered; after a compaction there is no verdict", () => {
  const view = readView(edited());
  expect(groupLines(view, access, false)).toEqual([
    "This group pays" + effect("2", 2522, 6),
    command("id-5", "id-3"),
  ]);
  expect(groupLines(view, access, true)).toEqual([
    "This group" + effect("2", 2522, "?"),
    command("id-5", "id-3"),
  ]);
});
test("with more large results than tidy accepts, the largest twelve are the group", () => {
  // The first, 1024, is the smallest and stays, in front of the others.
  const steps = Array.from("abcdefghijklm").flatMap((id, i) =>
    step(id, 1024 + i),
  );
  const ids = Array.from({ length: 12 }, (_, i) => `id-${25 - 2 * i}`);
  // Frees 12 × (11 + 1024) + 78.
  expect(lines([user, ...steps, stop, user])).toEqual([
    "This group pays" + effect("12 largest of 13", 12_498, 6),
    command(...ids),
  ]);
});
test("no lines without model edits, without groups or with fewer than two large results", () => {
  const two = [user, ...step("a", 1024), ...step("b", 1024), stop, user];
  expect(lines(two)).toHaveLength(2);
  expect(lines(two, { ...access, edit: false })).toEqual([]);
  expect(lines(two, { ...access, batches: false })).toEqual([]);
  expect(
    lines([user, ...step("a", 9000), ...step("b", 1023), stop, user]),
  ).toEqual([]);
  expect(lines([user])).toEqual([]);
});
const shower = (manager: ReturnType<typeof state>) => {
  const ctx = context({
    sessionManager: manager,
    isProjectTrusted: () => true,
    model: {},
  });
  return async (text: string, may = access) => {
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
};
const listed = (text: string) =>
  Array.from(text.matchAll(/^(id-\d+) (?:original|excluded) /gmu), (m) => m[1]);
test("the plain page lists unedited results first, largest first; other lists stay", async () => {
  const show = shower(edited());
  const text = await show("pictx");
  expect(text).toContain(" · unedited first, largest first · 3 · page 1/1 · ");
  expect(listed(text)).toEqual(["id-5", "id-3", "id-1"]);
  expect(listed(await show("pictx list largest"))).toEqual([
    "id-1",
    "id-5",
    "id-3",
  ]);
  const oldest = await show("pictx list oldest");
  expect(oldest).toContain(" · oldest · 3 · page 1/1 · ");
  expect(listed(oldest)).toEqual(["id-1", "id-3", "id-5"]);
  // Where no group can be made, the plain page is that list.
  for (const may of [
    { ...access, edit: false },
    { ...access, batches: false },
  ]) {
    const plain = await show("pictx", may);
    expect(plain).toContain(" · oldest · 3 · page 1/1 · ");
    expect(listed(plain)).toEqual(["id-1", "id-3", "id-5"]);
  }
});
test("the next page misses no result, with and without edited ones", async () => {
  const messages = [
    user,
    ...Array.from("abcdefg").flatMap((id, i) => step(id, 10 + i)),
    stop,
    user,
  ];
  const manager = state(messages);
  const show = shower(manager);
  const first = await show("pictx");
  expect(first).toContain(" · largest first · 7 · page 1/2 · ");
  expect(first).toContain("\nNext: pictx list largest 2");
  const rest = await show("pictx list largest 2");
  expect([...listed(first), ...listed(rest)]).toEqual(
    [13, 11, 9, 7, 5, 3, 1].map((n) => `id-${n}`),
  );
  const { digest } = required(readView(manager).pairs.get("id-13"));
  const data = {
    v: 1,
    id: "id-13",
    digest,
    action: "exclude",
    origin: "model",
    authorization: "automatic",
  };
  manager.append({ type: "custom", customType: kind, data });
  const after = await show("pictx");
  expect(listed(after)).toEqual([11, 9, 7, 5, 3, 1].map((n) => `id-${n}`));
  // Its page 2 would repeat id-1 and hide id-13.
  expect(after).toMatch(/\nNext: pictx list largest$/mu);
});
test("only the plain page has the lines, between its list and the locked results", async () => {
  const show = shower(
    state([
      user,
      ...step("a", 1024),
      ...step("b", 1024),
      ...step("f", 1500, true),
      stop,
      user,
    ]),
  );
  const text = await show("pictx");
  const marks = ["id-1 original", "This group pays", "Run alone:", "Locked,"];
  const places = marks.map((mark) => text.indexOf(mark));
  expect(places).not.toContain(-1);
  expect(places).toEqual(places.toSorted((a, b) => a - b));
  expect(text).not.toMatch(/RAW_|PRIVATE/);
  for (const other of ["pictx list", "pictx list largest", "pictx find a"]) {
    expect(await show(other)).not.toContain("This group");
  }
  const readonly = await show("pictx", { ...access, edit: false });
  expect(readonly).not.toMatch(/This group|tidy/);
});
