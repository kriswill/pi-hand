// The client's own /compact, with Pi's side played by the test. The real Pi is
// in client-compact.ts.
import { afterEach, expect, jest, test } from "bun:test";
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { catalog, CommandMenu, helpPanel } from "../tui/commands.ts";
import type { Event } from "../tui/rpc.ts";
import { altEnter, enter, esc, up } from "./queue-fixture.ts";
import { connected } from "./queue-pi.ts";
import { fixture, state } from "./session-fixture.ts";

type End = Extract<Event, { type: "compaction_end" }>;
const result = {
  summary: "SYNTHETIC",
  firstKeptEntryId: "kept",
  tokensBefore: 95_101,
  estimatedTokensAfter: 1234,
};
const ended = (more: Partial<End> = {}): End => ({
  type: "compaction_end",
  reason: "manual",
  result: undefined,
  aborted: false,
  willRetry: false,
  ...more,
});
const line =
  "Context compacted · 95,101 tokens before · about 1,234 after (Pi’s estimate)";

type Sent = { sent: ReadonlyArray<unknown> };
const typed = ({ sent }: Sent, type: string) =>
  sent.filter((command) =>
    JSON.stringify(command).includes(`"type":"${type}"`),
  );
const compacts = (h: Sent) => typed(h, "compact");
const chat = ({ client }: { client: ReturnType<typeof fixture>["client"] }) =>
  plain(client.chat.render(200).join("\n"));
const times = (text: string, part: string) => text.split(part).length - 1;

function idle() {
  const h = fixture();
  h.session.ready = true;
  h.session.firstSync = false;
  h.session.state = { ...state.data };
  return h;
}
// The connected client with Pi at rest, so that a prompt would start a run.
function resting() {
  const h = connected();
  h.session.firstSync = false;
  h.pi.settle();
  h.sent.length = 0;
  h.pi.rewind();
  return h;
}
type Host = ReturnType<typeof resting>;
// Sends /compact and returns Pi's side of it.
function compacting(h: Host, text = "/compact") {
  h.submit(text);
  const id = String(h.sent.length);
  const reply = { type: "response", command: "compact", id } as const;
  return {
    start: () => h.pi.emit({ type: "compaction_start", reason: "manual" }),
    done() {
      h.pi.emit(ended({ result }));
      h.pi.emit({ ...reply, success: true, data: result });
    },
    fail(error: string, aborted = false) {
      const errorMessage = aborted ? undefined : `Compaction failed: ${error}`;
      h.pi.emit(ended({ aborted, errorMessage }));
      h.pi.emit({ ...reply, success: false, error });
    },
  };
}
const prompts = (h: Sent) => typed(h, "prompt");
afterEach(() => {
  jest.useRealTimers();
});

test("/compact is in help and completion, and hides a command of that name", () => {
  const items = catalog([
    { name: "compact", source: "extension", description: "IMPOSTOR" },
  ]);
  const own = items.filter(({ name }) => name === "compact");
  expect(own).toHaveLength(1);
  expect(own[0]?.source).toBeUndefined();
  const help = plain(helpPanel(items).render(100).join("\n"));
  expect(help).toContain("/compact");
  expect(help).not.toContain("IMPOSTOR");
  const menu = new CommandMenu(() => 30);
  menu.items = items;
  menu.change("/compa");
  let text = "";
  menu.handle(
    "\t",
    "/compa",
    (value) => {
      text = value;
    },
    () => {},
  );
  expect(text).toBe("/compact ");
});

test("/compact sends one request, with the guidance only if there is any", () => {
  const bare = idle();
  bare.submit("/compact");
  expect(bare.sent).toEqual([{ type: "compact" }]);
  const guided = idle();
  guided.submit("/compact keep the valve table\nand the units");
  expect(guided.sent).toEqual([
    {
      type: "compact",
      customInstructions: "keep the valve table\nand the units",
    },
  ]);
});

const blockers: Record<string, (h: ReturnType<typeof idle>) => void> = {
  run: ({ events }) => events.receive({ type: "agent_start" }),
  "run that Pi has accepted": ({ events }) =>
    events.receive({
      type: "response",
      command: "prompt",
      id: "earlier",
      success: true,
      data: { disposition: "started" },
    }),
  shell: ({ submit }) => submit("!sleep 9"),
  settings: ({ session }) => {
    session.setting = "setting";
  },
  "automatic compaction": ({ events }) =>
    events.receive({ type: "compaction_start", reason: "threshold" }),
  "manual compaction": ({ submit }) => submit("/compact"),
  "session change": ({ sync }) => {
    sync.replace("new_session");
  },
  "run that Pi is still preparing": ({ session }) => {
    session.state = { ...state.data, isStreaming: true };
  },
  "unanswered prompt": ({ drafts }) => drafts.sent("open", { text: "open" }),
};
for (const [name, block] of Object.entries(blockers)) {
  test(`a ${name} refuses /compact, says why and keeps the text`, () => {
    const h = idle();
    block(h);
    const { length } = compacts(h);
    const before = chat(h);
    h.submit("/compact keep X");
    expect(compacts(h)).toHaveLength(length);
    expect(h.editor.getText()).toBe("/compact keep X");
    expect(chat(h).length).toBeGreaterThan(before.length);
    expect(chat(h)).not.toContain("Unsupported command");
  });
}

test("an old state refuses /compact only until Pi answers", () => {
  const h = idle();
  h.session.state = { ...state.data, isStreaming: true };
  h.submit("/compact");
  expect(compacts(h)).toEqual([]);
  expect(typed(h, "get_state")).toHaveLength(1);
  h.events.receive({ ...state, id: h.session.syncing });
  h.submit("/compact");
  expect(compacts(h)).toHaveLength(1);
});

test("a run that has ended no longer refuses /compact", () => {
  const h = idle();
  h.events.receive({ type: "agent_start" });
  h.session.state = { ...state.data, isStreaming: true };
  h.events.receive({ type: "agent_settled", aborted: false });
  h.submit("/compact");
  expect(compacts(h)).toHaveLength(1);
});

const hint = "Write the next prompt; it is sent after the compaction";
test("the prompt box offers to hold a prompt only when it would", () => {
  using h = resting();
  const pi = compacting(h);
  pi.start();
  expect(h.screen()).toContain(hint);
  h.key(esc);
  expect(h.screen()).not.toContain(hint);
  h.submit("REFUSED");
  expect(h.editor.getText()).toBe("REFUSED");
  h.editor.setText("");
  pi.fail("Compaction cancelled", true);
  // Pi compacts before the run of this prompt, and has not answered it.
  h.submit("GO");
  h.pi.emit({ type: "compaction_start", reason: "threshold" });
  expect(h.screen()).toContain("Compacting…");
  expect(h.screen()).not.toContain(hint);
  expect(h.screen()).not.toContain("enter queues a message");
  h.submit("REFUSED");
  expect(h.editor.getText()).toBe("REFUSED");
  expect(prompts(h)).toHaveLength(1);
});

test("a pending reload refuses /compact", () => {
  const h = fixture("empty");
  h.session.ready = true;
  h.session.state = { ...state.data };
  try {
    h.restart.reload?.request("Manual reload");
    h.submit("/compact");
    expect(compacts(h)).toEqual([]);
    expect(h.editor.getText()).toBe("/compact");
    expect(chat(h)).toContain("Before compacting: wait for reload.");
  } finally {
    h.restart.reload?.close();
  }
});

test("it shows work until Pi answers, then one line with Pi's numbers", () => {
  using h = resting();
  const pi = compacting(h);
  expect(h.screen()).toContain("Compacting…");
  pi.start();
  expect(h.screen()).toContain("Compacting…");
  expect(h.screen()).not.toContain("Write to the model");
  pi.done();
  expect(h.screen()).not.toContain("Compacting…");
  expect(times(chat(h), "Context compacted")).toBe(1);
  expect(chat(h)).toContain(line);
  expect(chat(h)).not.toContain("SYNTHETIC");
});

test("an automatic compaction gets the same line, once", () => {
  using h = connected();
  h.pi.emit({ type: "compaction_start", reason: "threshold" });
  h.pi.emit(ended({ reason: "threshold", result }));
  expect(times(chat(h), line)).toBe(1);
});

for (const error of [
  "Nothing to compact (session too small)",
  "Already compacted",
  "Synthetic failure",
]) {
  test(`Pi's own words are shown once: ${error}`, () => {
    using h = resting();
    const pi = compacting(h);
    pi.start();
    pi.fail(error);
    expect(times(chat(h), error)).toBe(1);
    expect(chat(h)).not.toContain("×2");
    expect(h.screen()).not.toContain("Compacting…");
    h.submit("/compact");
    expect(compacts(h)).toHaveLength(2);
  });
}

test("a refusal without any event still ends the work and is shown", () => {
  using h = resting();
  h.submit("/compact");
  h.pi.emit({
    type: "response",
    command: "compact",
    id: String(h.sent.length),
    success: false,
    error: "No such command",
  });
  expect(times(chat(h), "No such command")).toBe(1);
  expect(h.screen()).not.toContain("Compacting…");
});

test("Esc before a refusal without any event leaves nothing stopping", () => {
  using h = resting();
  h.submit("/compact");
  const id = String(h.sent.length);
  h.type("HELD", enter);
  h.key(esc);
  h.pi.emit({
    type: "response",
    command: "compact",
    id,
    success: false,
    error: "No such command",
  });
  h.type("NEXT", enter);
  h.pi.finish();
  expect(h.pi.delivered).toEqual(["NEXT", "HELD"]);
});

test("no client timer ends a compaction that takes ten minutes", () => {
  jest.useFakeTimers();
  using h = resting();
  const pi = compacting(h);
  pi.start();
  const before = h.client.chat.children.length;
  jest.advanceTimersByTime(600_000);
  expect(h.screen()).toContain("Compacting…  10m 00s");
  expect(h.client.chat.children).toHaveLength(before);
  expect(compacts(h)).toHaveLength(1);
  pi.done();
  expect(chat(h)).toContain(line);
});

test("success refreshes the context meter and the statistics", () => {
  jest.useFakeTimers();
  using h = resting();
  const pi = compacting(h);
  pi.start();
  const before = typed(h, "get_session_stats").length;
  pi.done();
  jest.advanceTimersByTime(100);
  expect(typed(h, "get_session_stats")).toHaveLength(before + 1);
});

for (const [name, key] of [
  ["Esc", esc],
  ["Ctrl+C", "\u0003"],
] as const) {
  test(`${name} cancels the compaction once Pi can hear it`, () => {
    using h = resting();
    const pi = compacting(h);
    // Pi would drop an abort that it reads before the compaction exists.
    h.key(key);
    expect(typed(h, "abort")).toEqual([]);
    pi.start();
    expect(typed(h, "abort")).toHaveLength(1);
    pi.fail("Compaction cancelled", true);
    expect(times(chat(h), "Compaction cancelled")).toBe(1);
    expect(h.screen()).not.toContain("Compacting…");
  });
  test(`${name} during the summary asks Pi to stop`, () => {
    using h = resting();
    const pi = compacting(h);
    pi.start();
    h.key(key);
    expect(typed(h, "abort")).toHaveLength(1);
    pi.fail("This operation was aborted", true);
    expect(chat(h)).toContain("Compaction cancelled");
    expect(chat(h)).not.toContain("This operation was aborted");
  });
}

test("a prompt typed meanwhile is held with its picture and sent once", () => {
  using h = resting();
  const pi = compacting(h);
  pi.start();
  h.drafts.stagePath("tests/assets/checks.png");
  h.type("NEXT", enter);
  h.type("THEN", altEnter);
  expect(prompts(h)).toEqual([]);
  expect(h.screen()).toContain("[2 queued here] · held · Pi is compacting");
  pi.done();
  h.pi.read();
  h.pi.finish();
  expect(h.pi.commands).toEqual([
    ["NEXT", "steering", 1],
    ["THEN", "followUp", 0],
  ]);
  expect(h.pi.delivered).toEqual(["NEXT", "THEN"]);
});

test("a prompt held through a failure is sent once too", () => {
  using h = resting();
  const pi = compacting(h);
  pi.start();
  h.type("NEXT", enter);
  pi.fail("Synthetic failure");
  h.pi.read();
  expect(h.pi.delivered).toEqual(["NEXT"]);
});

test("after Esc a held prompt waits for the next one, as after any Stop", () => {
  using h = resting();
  const pi = compacting(h);
  pi.start();
  h.type("HELD", enter);
  h.key(esc);
  h.type("EARLY", enter);
  expect(h.editor.getText()).toBe("EARLY");
  h.editor.setText("");
  pi.fail("Compaction cancelled", true);
  h.pi.read();
  expect(h.pi.delivered).toEqual([]);
  expect(h.screen()).toContain("[1 queued here] · wait for your next prompt");
  h.type("NEXT", enter);
  h.pi.finish();
  expect(h.pi.delivered).toEqual(["NEXT", "HELD"]);
});

test("opening the list just before a run starts does not hold the rest", () => {
  using h = resting();
  const pi = compacting(h);
  pi.start();
  h.type("A", enter, "B", enter);
  h.key(esc);
  pi.fail("Compaction cancelled", true);
  h.key("GO");
  h.key(enter);
  h.pi.emit({
    type: "response",
    command: "prompt",
    id: String(h.sent.length),
    success: true,
    data: { disposition: "started" },
  });
  h.key(up);
  h.pi.emit({ type: "agent_start" });
  h.key(esc);
  expect(h.screen()).not.toContain("wait for your next prompt");
  expect(prompts(h)).toHaveLength(2);
});

test("after a Stop, a prompt typed during /compact stays in the editor", () => {
  using h = connected();
  h.session.firstSync = false;
  h.type("A", altEnter, "B", altEnter, up);
  h.key(esc);
  h.pi.read();
  h.type(up);
  h.key(esc);
  h.pi.read();
  h.type(up);
  h.key("\u0003");
  h.pi.settle(true);
  h.key(esc);
  h.pi.read();
  expect(h.screen()).toContain("[2 queued here] · wait for your next prompt");
  const pi = compacting(h);
  pi.start();
  h.drafts.stagePath("tests/assets/checks.png");
  h.type("LEAD");
  expect(h.screen()).not.toContain("enter queues a message");
  for (const key of [enter, altEnter]) {
    h.type(key);
    expect(h.editor.getText()).toBe("LEAD");
    expect(h.drafts.pictures.count).toBe(1);
    expect(h.screen()).toContain("Not queued · Pi is compacting");
  }
  pi.done();
  h.pi.read();
  expect(h.pi.delivered).toEqual([]);
  expect(h.screen()).toContain("[2 queued here] · wait for your next prompt");
  // The synthetic model takes none.
  h.drafts.pictures.show();
  h.type(enter);
  h.pi.finish();
  expect(h.pi.delivered).toEqual(["LEAD", "A", "B"]);
});

test("only Pi's reply to /compact lets anything out, not the event before", () => {
  using h = resting();
  const pi = compacting(h);
  const id = String(h.sent.length);
  const reply = { type: "response", command: "compact" } as const;
  pi.start();
  h.type("NEXT", enter);
  const nothing = () => {
    h.submit("/compact");
    h.editor.setText("");
    h.pi.read();
    expect(prompts(h)).toEqual([]);
    expect(compacts(h)).toHaveLength(1);
  };
  h.pi.emit(ended({ result }));
  nothing();
  h.pi.emit({ ...reply, id: "another", success: true, data: result });
  nothing();
  h.pi.emit({ ...reply, id, success: true, data: result });
  h.pi.read();
  expect(prompts(h)).toHaveLength(1);
  expect(h.pi.delivered).toEqual(["NEXT"]);
});

const ends: Record<string, [Partial<End> | undefined, boolean, string]> = {
  "a veto by an extension": [{ aborted: true }, false, "done"],
  "a failure, then Esc before the reply": [
    { errorMessage: "Compaction failed: X" },
    true,
    "error",
  ],
  "a refusal without the event, after Esc": [undefined, true, "error"],
};
for (const [name, [event, stop, expected]] of Object.entries(ends)) {
  test(`the terminal status after ${name} is ${expected}`, () => {
    using h = resting();
    let last = "";
    h.client.status = (status) => {
      last = status;
    };
    const pi = compacting(h);
    const id = String(h.sent.length);
    if (event) {
      pi.start();
      h.pi.emit(ended(event));
    }
    if (stop) {
      h.key(esc);
    }
    h.pi.emit({
      type: "response",
      command: "compact",
      id,
      success: false,
      error: "X",
    });
    expect(last).toBe(expected);
  });
}

test("a held prompt can be taken back during the compaction", () => {
  using h = resting();
  const pi = compacting(h);
  pi.start();
  h.type("CHANGE ME", enter);
  h.type(up);
  expect(h.editor.getText()).toBe("CHANGE ME");
  pi.done();
  h.pi.read();
  expect(prompts(h)).toEqual([]);
});

test("a draft and its picture stay as they were", () => {
  using h = resting();
  h.drafts.stagePath("tests/assets/checks.png");
  const pi = compacting(h);
  h.editor.setText("half a thought");
  pi.start();
  pi.done();
  expect(h.editor.getText()).toBe("half a thought");
  expect(h.drafts.pictures.count).toBe(1);
  expect(prompts(h)).toEqual([]);
});
