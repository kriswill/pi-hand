// Context Studio must show the same screen and send Pi the same answers in both clients,
// after every key and click of random visits. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
  getNativeClipboard,
  setCapabilities,
  sliceByColumn,
  stripTerminalSequences,
} from "@earendil-works/pi-tui";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import type { JsonObject } from "../src/values.ts";
import { wire } from "../tui/client.ts";
import type { Inspector } from "../tui/inspector.ts";
import { inspectorHost } from "../tui/inspector.ts";
import { original } from "../tui/inspector-model.ts";
import { layout } from "../tui/inspector-view.ts";
import { fakeTerminal } from "./fake-terminal.ts";
import { pick, random } from "./native-random.ts";
import { randomPage, randomSnapshot } from "./native-studio-data.ts";
import { required } from "./required.ts";

const [native] = process.argv.slice(2);
if (!native) {
  throw Error("usage: native-studio.ts NATIVE_CLIENT");
}
// The clipboard is the user's. A copy must never get as far as this.
let copies = 0;
const clipboard = getNativeClipboard();
if (clipboard) {
  clipboard.setText = () => {
    copies++;
    return Promise.resolve();
  };
  // Pi asks for it again each time.
  assert.ok(getNativeClipboard() === clipboard);
}
delete process.env.WAYLAND_DISPLAY;
delete process.env.DISPLAY;
initTheme("dark");
setCapabilities({ images: null, trueColor: false, hyperlinks: false });
// The native client shows 24 hours. Both are told that UTC is the local time.
Object.defineProperty(Date.prototype, "toLocaleTimeString", {
  value(this: Date) {
    return this.toISOString().slice(11, 16);
  },
});
const sha = (text: string) =>
  new Bun.CryptoHasher("sha256").update(text).digest("hex");
const data = new Map([
  ["up", "\u001b[A"],
  ["down", "\u001b[B"],
  ["right", "\u001b[C"],
  ["left", "\u001b[D"],
  ["enter", "\r"],
  ["tab", "\t"],
  ["shift+tab", "\u001b[Z"],
  ["backspace", "\u007f"],
  ["pageUp", "\u001b[5~"],
  ["pageDown", "\u001b[6~"],
  ["home", "\u001b[H"],
  ["end", "\u001b[F"],
  ["ctrl+n", "\u000e"],
  ["ctrl+p", "\u0010"],
  ["ctrl+d", "\u0004"],
  ["ctrl+u", "\u0015"],
  ["space", " "],
]);
const named = Array.from(data.keys());
const letters = Array.from("jjkkgG[]vyzbbttmmaacffhjklsedruH?//");
const typed = ["f", "ail", "error", '"', "line 1", "é", "模", " ", "\nx", "İ"];
const sizes = [
  [34, 14],
  [46, 18],
  [62, 21],
  [66, 30],
  [84, 40],
  [85, 24],
  [99, 35],
  [105, 40],
  [161, 52],
  [30, 10],
] as const;

class Visit {
  readonly options: Array<string> = randomSnapshot("t1");
  readonly steps: Array<JsonObject> = [];
  readonly seen: Array<string> = [];
  private ui: Inspector;
  // A chart or a result of the history, in place of the list.
  private page?: ReturnType<ReturnType<typeof inspectorHost>["select"]>;
  private readonly host;
  private readonly terminal = fakeTerminal().terminal;
  private readonly client = wire(
    { cwd: process.cwd(), bin: "unused", args: ["--no-session"], env: {} },
    { send: () => "1", close() {}, async run() {} },
    {
      boot: { reloadStarted: 0, reloadId: undefined, incoming: undefined },
      scripted: true,
    },
  ).client;
  private effects: Array<string> = [];
  private closes = false;
  private frame: Array<string> = [];
  constructor() {
    this.client.ui.requestRender = () => {};
    Object.defineProperty(this.client.ui, "terminal", {
      value: this.terminal,
    });
    this.resize(100, 40);
    this.host = inspectorHost(this.client.ui, () => {
      this.closes = true;
    });
    this.ui = this.list(this.select(this.options));
  }
  private resize(columns: number, rows: number) {
    Object.assign(this.terminal, { columns, rows });
  }
  private select(options: Array<string>) {
    return this.host.select(options, (answer) =>
      this.effects.push(`> ${answer}`),
    );
  }
  private list(shown: typeof this.page) {
    assert.ok(shown && "model" in shown);
    return shown;
  }
  private open(options: Array<string>) {
    this.note({ do: "open", options }, () => {
      const shown = this.select(options);
      if (!shown) {
        this.seen.push("lost");
        this.over = true;
        return;
      }
      this.page = "model" in shown ? undefined : shown;
      this.ui = "model" in shown ? shown : this.ui;
    });
  }
  // Where a picture goes, each client draws its own way.
  private withoutPicture(rows: Array<string>) {
    const { model } = this.ui;
    const { columns: width, rows: height } = this.terminal;
    if (this.page || !model.entry?.picture || !rows[1] || model.help) {
      return rows;
    }
    const g = layout(width, height, model.full, model.mapping);
    const left = g.stacked || !g.list ? 2 : g.list + 3;
    const size = g.detailWidth - 3;
    this.effects.push(`picture ${left} ${g.top + 1} ${size} ${g.body}`);
    return rows.map((row, y) =>
      y > g.top && y <= g.top + g.body
        ? sliceByColumn(row, 0, left) +
          " ".repeat(size) +
          sliceByColumn(row, left + size, width)
        : row,
    );
  }
  private note(step: JsonObject, act: () => void) {
    this.steps.push(step);
    this.effects = [];
    this.closes = false;
    act();
    if (this.closes) {
      this.seen.push("closes");
    }
    if (this.over) {
      return;
    }
    const rows = (this.page ?? this.ui).render(this.terminal.columns);
    this.frame = this.withoutPicture(rows.map(stripTerminalSequences));
    const text = this.frame.map((row) => row.trimEnd()).join("\n");
    this.seen.push([text, ...this.effects].join("\n"));
  }
  private input(text: string) {
    (this.page ?? this.ui).handleInput?.(text);
  }
  // Whether y would copy now, from the key or a click on it.
  private copies() {
    const { model } = this.ui;
    return (
      !this.page &&
      !model.editing &&
      !model.help &&
      !model.snapshot.proposal &&
      !model.hidden &&
      !!model.entry &&
      this.frame.length === this.terminal.rows
    );
  }
  private copy(step: JsonObject) {
    this.note(step, () => {
      const { model } = this.ui;
      model.notice = "";
      if (this.copies()) {
        this.effects.push(`copy ${sha(original(required(model.entry)))}`);
      }
      this.ui.invalidate();
    });
  }
  private key(key: string, text: string) {
    const typed = text.length > 1 || text < " " || text > "~" ? "" : text;
    const step = { do: "key", key, text: typed };
    const { model } = this.ui;
    // While searching, and only then, it is a letter.
    if (key === "y" && !model.editing && !this.page) {
      this.copy(step);
    } else {
      this.note(step, () => this.input(data.get(key) ?? text));
    }
  }
  private mouse(type: TuiMouseEvent["type"], more: Partial<TuiMouseEvent>) {
    const { columns: width, rows: height } = this.terminal;
    const event: TuiMouseEvent = {
      type,
      button: "left",
      x: 0,
      y: 0,
      width,
      height,
      screenX: 0,
      screenY: 0,
      shift: false,
      alt: false,
      ctrl: false,
      ...more,
    };
    const { x, y, shift, wheelDelta = 0 } = event;
    const by = Math.abs(wheelDelta);
    const step = { do: type, x, y, shift, by, up: wheelDelta < 0 };
    if (type === "click" && !this.page && this.ui.view.hit(x, y) === "y") {
      this.copy(step);
    } else {
      this.note(step, () => (this.page ?? this.ui).handleMouse?.(event));
    }
  }
  private point() {
    const { columns, rows } = this.terminal;
    // More often on something that can be clicked.
    const row = random(3) ? pick(["0", "2", "-3", "-2"]) : `${random(rows)}`;
    const y = Number(row) < 0 ? rows + Number(row) : Number(row);
    return { x: random(columns), y };
  }
  // What our extension opens after an answer about the history.
  private go(answer: string) {
    const parent = this.ui.model.snapshot.token;
    const next = answer.startsWith("back")
      ? this.reading
        ? "chart"
        : "resume"
      : answer.startsWith("preview")
        ? "working"
        : "history";
    const page = random(8) ? next : "refused";
    this.reading = page === "working";
    this.open([randomPage(page, random(12) ? parent : "other")]);
  }
  private reading = false;
  // A page that does not fit ends the visit.
  private over = false;
  private paste() {
    const text = pick(typed);
    // Several letters at once are a paste.
    const long = text.length > 1;
    const key = long ? "paste" : text === " " ? "space" : text;
    this.note({ do: "key", key, text }, () =>
      this.input(long ? `\u001b[200~${text}\u001b[201~` : text),
    );
  }
  private size() {
    const [x, y] = sizes[random(sizes.length)] ?? [100, 40];
    this.note({ do: "size", x, y }, () => this.resize(x, y));
  }
  private readonly deeds = [
    ...Array.from({ length: 8 }, () => () => {
      const key = pick(letters);
      this.key(key, key);
    }),
    ...Array.from({ length: 5 }, () => () => {
      const key = pick(named);
      this.key(key, data.get(key) ?? "");
    }),
    () => this.paste(),
    () =>
      this.note({ do: "escape" }, () => {
        this.closes = !this.host.escape();
      }),
    () => this.size(),
    () => {
      if (random(3)) {
        this.pointer();
      } else {
        this.open(randomSnapshot(random(4) ? "t1" : "t2"));
      }
    },
    ...Array.from({ length: 3 }, () => () => this.pointer()),
  ];
  private act() {
    const last = this.seen.at(-1)?.split("\n").at(-1) ?? "";
    if (/^> (?:history|back|preview):/u.test(last)) {
      this.go(last.slice(2));
    } else {
      this.deeds[random(this.deeds.length)]?.();
    }
  }
  private pointer() {
    const at = this.point();
    const shift = random(6) === 0;
    if (random(4) === 0) {
      this.mouse("wheel", {
        ...at,
        wheelDelta: (random(3) + 1) * (random(2) ? 1 : -1),
      });
    } else if (random(6) === 0) {
      const x = this.terminal.columns - 2;
      const [from, to] = [
        random(this.terminal.rows),
        random(this.terminal.rows),
      ];
      this.mouse("press", { x, y: from });
      this.mouse("drag", { x, y: to });
      this.mouse("release", { x, y: to });
    } else {
      this.mouse("click", { ...at, shift });
    }
  }
  play(steps: number) {
    this.note({ do: "look" }, () => {});
    for (let i = 0; i < steps && !this.over; i++) {
      this.act();
    }
    return this;
  }
}

async function ask(asks: Array<JsonObject>) {
  const run = Bun.spawn([native ?? "", "--check-lists"], {
    stdin: new Blob([asks.map((x) => `${JSON.stringify(x)}\n`).join("")]),
    stdout: "pipe",
    stderr: "inherit",
  });
  const lines = (await new Response(run.stdout).text()).trimEnd().split("\n");
  assert.equal(await run.exited, 0);
  return lines.map((line) => {
    const answer: unknown = JSON.parse(line);
    assert.ok(Array.isArray(answer));
    return answer.map(String);
  });
}
const question = ({ options, steps }: Visit, whole = 0) => ({
  ask: "studio",
  options,
  steps: steps.map((step) => JSON.stringify(step)),
  whole,
});
const hashed = (seen: string, extras: number) => {
  const lines = seen.split("\n");
  const at = lines.length - extras;
  return [sha(lines.slice(0, at).join("\n")), ...lines.slice(at)].join("\n");
};
const extras = (seen: string) =>
  seen.split("\n").filter((line) => /^(?:> |copy |picture )/u.test(line))
    .length;

const visits = Array.from({ length: Number(process.env.VISITS ?? 800) }, () =>
  new Visit().play(20 + random(60)),
);
const answers = await ask(visits.map((visit) => question(visit)));
let compared = 0;
for (const [i, visit] of visits.entries()) {
  const got = answers[i] ?? [];
  const wrong = visit.seen.findIndex(
    (seen, n) =>
      got[n] !==
      (seen === "closes" || seen === "lost"
        ? seen
        : hashed(seen, extras(seen))),
  );
  if (wrong >= 0) {
    // "closes" takes a line of its own.
    const step =
      wrong +
      1 -
      visit.seen.slice(0, wrong).filter((x) => x === "closes" || x === "lost")
        .length;
    const [shown] = await ask([question(visit, step)]);
    throw Error(
      `Visit ${i}, step ${step}: ${JSON.stringify(visit.steps.slice(Math.max(0, step - 12), step)).slice(-(Number(process.env.TAIL) || 1100))}\nTYPESCRIPT\n${visit.seen[wrong]}\nNATIVE\n${shown?.[wrong]}`,
    );
  }
  compared += visit.seen.length;
}
assert.equal(copies, 0, "nothing reaches the clipboard");
console.log(
  `Studio: ${compared} screens of ${visits.length} visits are alike in both clients.`,
);
process.exit(0);
