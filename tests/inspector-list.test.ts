import { snapshot } from "../src/context/picker.ts";
import { readView } from "../src/context/projection.ts";
import { context } from "./pi-fixture.ts";
import {
  state as session,
  user,
  assistant,
  call,
  result,
  stop,
} from "./context-fixture.ts";
import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { Entry, Snapshot } from "../src/context/inspector.ts";
import { Inspector } from "../tui/inspector.ts";
import { InspectorView } from "../tui/inspector-view.ts";
import { InspectorModel, bookmark, working } from "../tui/inspector-model.ts";
import { fixture } from "./session-fixture.ts";
import { required } from "./required.ts";

const note: Entry = {
  id: "A",
  role: "user",
  title: "Gauge note",
  body: "Gauge A",
  time: 0,
  bytes: 7,
  summary: "",
  command: "",
  actions: "",
  omitted: false,
};
const shell: Entry = {
  ...note,
  id: "X",
  role: "Bash",
  title: "Gauge echo",
  command: "true",
  body: "Zinc",
  actions: "d",
};
const data: Snapshot = {
  entries: [note, shell],
  token: "t",
  proposal: "",
  usage: "",
  percent: null,
  undo: true,
};
function open(snapshot = data, state = bookmark("t")) {
  const model = new InspectorModel(snapshot, state);
  const answers: Array<string> = [];
  const ui = new Inspector(fixture().client.ui, model, (v) => answers.push(v));
  const draw = (width = 108) => ui.render(width).map(plain).join("\n");
  function key(k: string, width = 108) {
    if (k === "esc") {
      ui.escape();
    } else {
      ui.handleInput(k);
    }
    return draw(width);
  }
  draw();
  return { model, draw, key, answers };
}

test("List sorts working estimates within literal/fuzzy tiers without moving focus", () => {
  const entries: Array<Entry> = [
    {
      ...shell,
      id: "saved",
      title: "abc sweep",
      bytes: 17_716,
      tokens: 53,
      summary: "width exception",
      actions: "edr",
    },
    { ...note, id: "unknown", title: "abc" },
    {
      ...shell,
      id: "again",
      title: "abc retest",
      bytes: 109,
      tokens: 58,
      actions: "",
      latest: true,
    },
    { ...note, id: "tie", title: "abc", tokens: 58 },
    { ...note, id: "zero", title: "abc", tokens: 0 },
    { ...note, id: "fuzzy", title: "a b c", tokens: 900 },
  ];
  const { key, model, draw } = open({ ...data, entries });
  for (const ch of "/abc\r") {
    key(ch);
  }
  const sorted = key("z");
  expect(model.rows).toEqual([2, 3, 0, 4, 1, 5]);
  expect(model.entry?.id).toBe("saved");
  expect(sorted).toContain("Largest match · You ~900 · Protected");
  expect(sorted).toMatch(/Summary ~53/);
  expect(sorted).toContain("17.3 KiB");
  expect(sorted).toMatch(/Protected ~0/);
  expect(sorted).toMatch(/Protected \?/);
  expect(draw(34)).toContain("Working ↓");
  expect(key("\t")).toContain("Largest match · Bash ~58 · Protected");
  expect(model.entry?.id).toBe("saved");
  key("g");
  expect(model.entry?.id).toBe("again");
  key("\u007f");
  expect(model.entry?.id).toBe("saved");
  expect(model.rows).toEqual([0, 1, 2, 3, 4, 5]);
});
test("largest match uses permitted measurements, no teaser or inherited evidence", () => {
  const entries: Array<Entry> = [
    { ...note, id: "local", role: "Private !!", tokens: 8888 },
    { ...shell, id: "gone", omitted: true, actions: "r", tokens: 2000 },
    {
      ...note,
      id: "hidden",
      role: "custom",
      body: "Hidden extension message",
      tokens: 7777,
    },
    {
      ...note,
      id: "reason",
      role: "assistant",
      blocks: [{ kind: "note", label: "", value: "[Protected reasoning]" }],
      tokens: 6666,
    },
    { ...note, id: "missing" },
  ];
  for (const [role, name] of [
    ["user", "You"],
    ["toolResult", "Tool"],
    ["Image", "Image"],
    ["Bash", "Bash"],
  ] as const) {
    const target = {
      ...note,
      role,
      title: "NO_TEASER",
      body: "different",
      tokens: 1200,
      latest: true,
    };
    const { draw, key, model } = open({
      ...data,
      entries: [...entries, target],
    });
    const heading = required(draw().split("\n")[0]);
    expect(heading).toContain(`Largest match · ${name} ~1,200 · Protected`);
    expect(heading).not.toContain(target.title);
    expect(draw()).toContain("Local");
    expect(draw()).toContain("Omitted ~2,000");
    expect(draw()).not.toMatch(/~(?:8,888|7,777|6,666)/);
    for (const c of '/"gauge"\r') {
      key(c);
    }
    expect(model.largestMatch).toBeUndefined();
    expect(draw()).not.toContain("Largest match");
  }
});
test("List keeps earlier target through summary, cancellation and restore, never adopts a missing neighbor on sort", () => {
  const state = bookmark("t");
  state.largest = true;
  state.id = shell.id;
  for (const summary of ["", "", "kept", ""]) {
    const edited = { ...shell, tokens: summary ? 53 : 4461, summary };
    const { model, draw } = open(
      { ...data, entries: [{ ...note, tokens: 58 }, edited] },
      state,
    );
    expect(model.entry?.id).toBe(shell.id);
    expect(model.position).toBe(summary ? 1 : 0);
    expect(draw(56)).toContain(summary ? "Summary ~53" : "~4,461");
  }
  const { model, key, answers } = open(
    { ...data, entries: [{ ...shell, id: "neighbor" }] },
    state,
  );
  expect(model.entry).toBeUndefined();
  key("z");
  key("d");
  expect(model.entry).toBeUndefined();
  expect(answers).toEqual([]);
});
test("same-cell clicks toggle heat twice without changing filter or marks", () => {
  for (const marked of [false, true]) {
    for (const width of [79, 80, 81, 82, 83, 84]) {
      const m = new InspectorModel({ ...data, history: true }, bookmark("t"));
      const ui = new Inspector(fixture().client.ui, m, () => {
        throw Error("unexpected action");
      });
      const nav = () => required(ui.render(width).map(plain).at(-2));
      nav();
      ui.handleInput("b");
      nav();
      if (marked) {
        ui.handleInput(" ");
      }
      const initial = nav();
      const x = initial.indexOf("t Original");
      expect(x).toBeGreaterThan(0);
      const height = ui.render(width).length;
      const y = height - 2;
      for (const original of [true, false]) {
        ui.handleMouse({
          type: "click",
          button: "left",
          x,
          y,
          width,
          height,
          screenX: x,
          screenY: y,
          ctrl: false,
          shift: false,
          alt: false,
        });
        expect(nav().indexOf(original ? "t Working" : "t Original")).toBe(x);
        expect(m.state.hive.original).toBe(original);
        expect(m.tab).toBe("All");
        expect(m.state.hive.marks.size).toBe(marked ? 1 : 0);
      }
      expect(nav()).toBe(initial);
    }
  }
});
test("an exit receipt never promotes a passing check or previews an unselected failure", () => {
  for (const i of [0, 50, 100]) {
    const body = Array.from({ length: 101 }, (_, j) =>
      j === i ? "FAIL_56" : "PASS_80",
    ).join("\n");
    const entry = { ...shell, tokens: 800, outcome: "Exit code: 0", body };
    const { draw, key, model } = open({ ...data, entries: [note, entry] });
    expect(draw()).not.toMatch(/PASS_80|FAIL_56|Exit code|success/i);
    const selected = key("j");
    expect(selected).toContain("Exit code: 0");
    expect(selected.split("\n").slice(0, 5).join("\n")).not.toMatch(
      /PASS_80|FAIL_56|Exit code/,
    );
    for (const c of '/"FAIL_56"\r') {
      key(c);
    }
    expect(draw()).toContain("FAIL_56");
    expect(model.entry?.id).toBe(entry.id);
  }
});
test("latest attached image can lead working List without gaining an action", () => {
  const source = session([
    {
      ...user,
      content: [
        { type: "text", text: "Review" },
        {
          type: "image",
          mimeType: "image/png",
          data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        },
      ],
    },
  ]);
  const s = snapshot(context(), readView(source), "t");
  const { draw, model } = open(s);
  expect(model.largestMatch?.picture?.mimeType).toBe("image/png");
  expect(model.largestMatch?.actions).toBe("");
  expect(draw()).toMatch(/Largest match · Image ~[\d,]+ · Protected/);
});
test("Hive still orders original heat independently and Logs still uses source bytes", () => {
  const saved = {
    ...shell,
    tokens: 53,
    originalTokens: 4461,
    bytes: 17_716,
    summary: "width 56",
    actions: "edr",
  };
  const { model, key } = open({
    ...data,
    entries: [
      saved,
      { ...shell, id: "other", tokens: 58, originalTokens: 58, bytes: 109 },
    ],
  });
  key("z");
  expect(model.rows).toEqual([1, 0]);
  key("b");
  expect(model.rows).toEqual([1, 0]);
  key("t");
  expect(model.rows).toEqual([0, 1]);
  key("b");
  expect(model.rows).toEqual([1, 0]);
  key("b");
  model.state.filter = model.tabs.indexOf("Logs");
  model.refresh(true);
  expect(model.rows).toEqual([0]);
});

const secret = {
  type: "thinking",
  thinking: "SYNTHETIC_HIDDEN_SENTINEL",
} as const;
const report = { type: "text", text: "Visible report. ".repeat(600) } as const;
const tool = {
  ...call,
  arguments: { command: "echo fixture", description: report.text },
};
for (const [label, message] of [
  ["plain", { ...stop, content: [report] }],
  ["mixed text", { ...stop, content: [secret, report] }],
  ["mixed tool", { ...assistant, content: [secret, tool] }],
] as const) {
  test(`List ranks the supplied whole-entry cost for ${label}`, () => {
    const source = session([
      user,
      { ...message, content: [...message.content] },
      ...(label === "mixed tool" ? [result] : []),
      user,
    ]);
    const s = snapshot(context(), readView(source), "t");
    const target = required(s.entries.find((e) => e.role === "assistant"));
    expect(JSON.stringify(s)).not.toContain(secret.thinking);
    expect(target.actions).toBe("");
    const total = "~" + required(target.tokens).toLocaleString("en-US");
    const { model, key, answers } = open(s);
    const ordered = key("z");
    expect(model.entry?.role).toBe("user");
    expect(model.largestMatch).toBe(target);
    expect(ordered).toContain("Largest match · Pi " + total);
    const frame = key("g");
    expect(model.entry).toBe(target);
    expect(required(frame.split("\n")[4])).toContain(total);
    expect(frame).toContain(`Working: Included · ${total} tokens`);
    expect(frame).not.toContain(secret.thinking);
    key("d");
    key("e");
    expect(answers).toEqual([]);
  });
}
test("placeholder, hidden, local and missing are not zero or ranking candidates", () => {
  const source = session([
    user,
    { ...stop, content: [secret] },
    { ...stop, content: [secret, { type: "text", text: "  " }] },
    {
      role: "custom",
      customType: "private",
      display: false,
      content: secret.thinking,
      details: undefined,
      timestamp: 1,
    },
    {
      role: "bashExecution",
      command: "echo local",
      output: "local",
      timestamp: 1,
      exitCode: 0,
      cancelled: false,
      truncated: false,
      excludeFromContext: true,
    },
    { ...user, content: "" },
  ]);
  const s = snapshot(context(), readView(source), "t");
  expect(JSON.stringify(s)).not.toContain(secret.thinking);
  expect(s.entries.map((e) => e.role)).toEqual([
    "user",
    "Private !!",
    "custom",
    "assistant",
    "assistant",
    "user",
  ]);
  const zero = required(s.entries[0]);
  expect(zero.tokens).toBe(0);
  const missing = { ...zero, id: "legacy", tokens: undefined };
  const { model, key, draw } = open({ ...s, entries: [missing, ...s.entries] });
  expect(draw()).toContain("Local");
  expect(draw()).toContain("~0");
  key("z");
  expect(model.rows).toEqual([6, 1, 0, 2, 3, 4, 5]);
  expect(model.largestMatch?.id).toBe(s.entries.at(-1)?.id);
  for (const entry of [missing, ...s.entries.slice(1, 5)]) {
    expect(working(entry)).toBeUndefined();
    expect(entry.actions).toBe("");
    model.select(model.rows.indexOf(model.snapshot.entries.indexOf(entry)));
    const frame = draw();
    expect(frame).not.toContain(secret.thinking);
    expect(frame).not.toContain("Working: Included · ~");
  }
});
test("protected titles use available List cells and summary detail reserves progress first", () => {
  const saved = {
    ...shell,
    title: "Sweep footer widths",
    summary: "exception",
    tokens: 53,
    bytes: 17_716,
    body: "line\n".repeat(800),
  };
  const { draw, key } = open({
    ...data,
    entries: [
      {
        ...note,
        title: "Resolve footer overflow at 56 columns",
        tokens: 12_345,
      },
      saved,
    ],
  });
  for (const w of [85, 86, 87, 88, 89, 90, 115]) {
    const row = required(draw(w).split("\n")[4]);
    expect(row).toContain("Resolve foot");
    expect(row).toContain("~12,345");
    expect(draw(w)).toContain("Protected");
  }
  key("j");
  expect(draw(34)).toMatch(/Sweep footer widths +1–\d+\/\d+/);
  expect(draw(56)).toContain("Source 17.3 KiB");
});

test("Pi estimate stays distinct from working rows and Hive heat", () => {
  const { model: m } = open({
    ...data,
    usage: "~12,000 / 24,000 tokens",
    percent: 50,
  });
  const view = new InspectorView();
  for (const hive of [false, true]) {
    if (hive) {
      m.state.hive.toggle(m);
    }
    for (const width of [56, 65, 66, 67, 80, 98, 99, 100, 115]) {
      const header = plain(required(view.render(m, width, 20)[1]));
      expect(visibleWidth(header)).toBe(width);
      expect(header).toContain(hive ? "◈ Hive" : "◈ Context");
      expect(header.includes("Pi estimate ~12,000 / 24,000 · 0 edits")).toBe(
        width >= 66,
      );
      expect(header.includes("50%")).toBe(width >= 99);
      expect(header.includes("% free")).toBe(hive && width >= 99);
      expect(header.includes("Working ~")).toBe(hive && width < 66);
    }
  }
  m.help = true;
  expect(view.render(m, 115, 46).map(plain).join("\n")).toContain(
    "can lag working edits",
  );
});

test("missing and post-compaction usage do not imply an estimate or percent", () => {
  for (const usage of [
    undefined,
    { tokens: null, percent: null, contextWindow: 100_000 },
  ]) {
    const data = snapshot(
      context({ getContextUsage: () => usage }),
      readView(session()),
      "test",
    );
    const m = new InspectorModel(data, bookmark("test"));
    const header = plain(required(new InspectorView().render(m, 99, 20)[1]));
    expect(header).toContain("Usage unknown · 0 edits");
    expect(header).not.toMatch(/~|%|Pi estimate/);
  }
});

test("compact Pi estimate leaves the deep List position intact", () => {
  const many = {
    ...data,
    entries: Array.from({ length: 3000 }, (_, i) => ({
      ...note,
      id: String(i),
    })),
    usage: "~509,382 / 1,000,000 tokens",
  };
  const model = new InspectorModel(many, bookmark(many.token));
  model.select(2999);
  const header = plain(required(new InspectorView().render(model, 66, 20)[1]));
  expect(header).toContain("3000/3000 ");
  expect(header).toContain("Pi est. ~509,382 / 1,000,000 · 0 edits");
});
