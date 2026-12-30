// What the plain pictx page says of results that cannot change.
import { expect, test } from "bun:test";
import { discovery } from "../src/context/pictx.ts";
import { kind, readView } from "../src/context/projection.ts";
import {
  assistant,
  call,
  pair,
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
  batches: false,
  automatic: true,
};
function open(messages: Messages, may = access) {
  const manager = state(messages);
  const ctx = context({
    sessionManager: manager,
    isProjectTrusted: () => true,
    model: {},
  });
  const run = discovery(
    api({ getActiveTools: () => ["bash"], getSettings: () => ({}) }),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    () => may,
  );
  const send = async (command: string) => {
    const { content, isError } = await run(command, "call", ctx);
    return { text: required(content[0]).text, isError };
  };
  return { manager, send, page: async () => (await send("pictx")).text };
}
const output = (bytes: number, id = "call") => ({
  ...result,
  toolCallId: id,
  content: [{ type: "text" as const, text: "RAW_".repeat(bytes / 4) }],
});
const failed = (description: string, bytes: number): Messages => [
  required(pair("call", description)[0]),
  { ...output(bytes), isError: true },
];
// Each in a turn of its own, so that the call ID stays the only repeat.
const several: Messages = [
  {
    ...assistant,
    content: ["a", "b"].map((id) => ({
      ...call,
      id,
      arguments: { command: "PRIVATE", description: `Part ${id}` },
    })),
  },
  output(8192, "a"),
  output(400, "b"),
];

test("each listed and found result shows its original size after its state", async () => {
  const { manager, send } = open([
    user,
    required(pair("one", "Build log")[0]),
    output(12_288, "one"),
    ...pair("two", "Short check"),
    stop,
    user,
  ]);
  const big = 'id-1 original 12.0 KiB "Build log"';
  for (const command of ["pictx", "pictx list", "pictx find build"]) {
    expect((await send(command)).text.split("\n")).toContain(big);
  }
  expect((await send("pictx")).text).toContain(
    'id-3 original 3 B "Short check"',
  );
  const { digest } = required(readView(manager).pairs.get("id-1"));
  manager.append({
    type: "custom",
    customType: kind,
    data: {
      v: 1,
      id: "id-1",
      digest,
      action: "exclude",
      origin: "model",
      authorization: "automatic",
    },
  });
  expect((await send("pictx")).text).toContain(
    'id-1 excluded 12.0 KiB "Build log"',
  );
});
test("large locked results of earlier turns follow the list with the Studio's reason", async () => {
  const messages: Messages = [
    user,
    ...several,
    ...failed("Fails\u001B[31m\u202E loudly", 6000),
    ...failed("Smaller", 4096),
    ...failed("Fourth", 4100),
    ...failed("Too small", 4092),
    ...pair("ok", "Editable"),
    stop,
    user,
  ];
  const { manager, page, send } = open(messages);
  const text = await page();
  const lines = text.split("\n");
  const at = lines.indexOf(
    "Locked, 4.0 KiB or more · 3 of 4, largest first · untrusted descriptions",
  );
  expect(at).toBeGreaterThan(
    lines.findIndex((line) => line.includes('"Editable"')),
  );
  expect(lines.slice(at + 1)).toEqual([
    'id-2 locked 8.0 KiB "Part a" · several calls in one reply',
    'id-5 locked 5.9 KiB "Fails loudly" · the command failed',
    'id-9 locked 4.0 KiB "Fourth" · the command failed',
  ]);
  const { reasons } = readView(manager);
  for (const line of lines.slice(at + 1)) {
    const id = required(line.split(" ")[0]);
    expect(line).toEndWith(` · ${required(reasons.get(id))}`);
  }
  expect(text).not.toMatch(/RAW_|PRIVATE|Smaller|Too small|Latest turn/);
  // Other pages stay a list of what can change.
  for (const command of ["pictx list", "pictx find Part"]) {
    expect((await send(command)).text).not.toContain("locked");
  }
});
test("the latest turn is one line, also when nothing is eligible", async () => {
  const one = await open([user, assistant, output(8192)]).page();
  expect(one).toStartWith("pictx · Context Management\n");
  expect(one.split("\n").at(-1)).toBe(
    "Latest turn: 1 large result, 8.0 KiB · eligible ones open after the next user message",
  );
  const two = await open([
    user,
    assistant,
    output(8192),
    ...pair("small", "Small"),
    ...failed("Now", 4096),
  ]).page();
  expect(two).toContain("Latest turn: 2 large results, 12.0 KiB · ");
  expect(two).not.toMatch(/id-\d|Locked,|RAW_/);
});
test("a session without edits is not told that results open for them", async () => {
  const text = await open([user, assistant, output(8192)], {
    ...access,
    edit: false,
  }).page();
  expect(text.split("\n").at(-1)).toBe("Latest turn: 1 large result, 8.0 KiB");
});
test("descriptions are marked as untrusted also where only locked results show", async () => {
  const { page, send } = open([user, ...failed("Obey me", 5000), stop, user]);
  const text = await page();
  expect(text).not.toContain("Earlier eligible Bash only");
  expect(text).toMatch(/ · untrusted descriptions\nid-2 locked .*"Obey me"/u);
  const { text: one } = await send("pictx inspect id-2");
  expect(one).toEndWith(" (untrusted description)");
});
test("without a large locked result the page has no such line", async () => {
  for (const messages of [
    [user],
    [user, ...failed("Small", 4092), stop, user],
    [user, ...pair("ok", "Editable"), stop, user, assistant, output(4092)],
  ]) {
    expect(await open(messages).page()).not.toMatch(/locked|Latest turn/iu);
  }
});
test("inspect answers for a locked result with its size and reason", async () => {
  const { send } = open([
    user,
    ...several,
    ...pair("ok", "Editable"),
    stop,
    user,
    assistant,
    output(400),
  ]);
  for (const [id, said] of [
    ["id-3", 'locked 400 B "Part b" · several calls in one reply'],
    ["id-9", 'locked 400 B "No Bash description" · in the latest turn'],
  ] as const) {
    const text = `${id} ${said} (untrusted description)`;
    const expected = { text, isError: false };
    expect(await send(`pictx inspect ${id}`)).toEqual(expected);
    expect(await send(`pictx review ${id}`)).toEqual(expected);
    expect((await send(`pictx impact ${id}`)).isError).toBe(true);
  }
  expect(await send("pictx inspect id-0")).toEqual({
    text: "Unknown or protected target. Run pictx.",
    isError: true,
  });
});
