// The colours of the context hive in both clients, for native-reading.ts.
import { okhslColor, setCapabilities } from "@earendil-works/pi-tui";
import type { JsonObject } from "../src/values.ts";
import { wire } from "../tui/client.ts";
import { tangerine } from "../tui/highlight.ts";
import { inspectorHost } from "../tui/inspector.ts";
import { setPalette } from "../tui/view-style.ts";
import { fakeTerminal } from "./fake-terminal.ts";
import { randomSnapshot } from "./native-studio-data.ts";
import { random } from "./native-random.ts";
import { required } from "./required.ts";

const hex = (values: Array<string>) =>
  `#${values.map((v) => Number(v).toString(16).padStart(2, "0")).join("")}`;
type Pen = { front: string; ground: string };
/** The pen after the numbers of one escape sequence. */
function dipped(pen: Pen, [first = "", ...rest]: Array<string>): Pen {
  const next = (changed: Partial<Pen>, skip = 0) =>
    rest.length > skip
      ? dipped({ ...pen, ...changed }, rest.slice(skip))
      : { ...pen, ...changed };
  switch (first) {
    case "38":
      return next({ front: hex(rest.slice(1, 4)) }, 4);
    case "48":
      return next({ ground: hex(rest.slice(1, 4)) }, 4);
    case "39":
      return next({ front: "" });
    case "49":
      return next({ ground: "" });
    case "":
    case "0":
      return next({ front: "", ground: "" });
    default:
      return next({});
  }
}
/** The front and ground of each cell that has a ground, and of the hive's own words. */
function cells(rows: ReadonlyArray<string>, words: Set<string>) {
  return rows.flatMap((row) => {
    let pen: Pen = { front: "", ground: "" };
    return row.split("\u001b[").flatMap((part, i) => {
      const end = i ? part.indexOf("m") : -1;
      if (i) {
        pen = dipped(pen, part.slice(0, end).split(";"));
      }
      const { front, ground } = pen;
      return ground || words.has(front)
        ? Array.from(part.slice(end + 1), () => `${front} ${ground}`)
        : [];
    });
  });
}
type Same = (ask: JsonObject, expected: Array<string>) => void;
// Shell, Chat, Images and Other, as in tui/hive-view.ts.
const names = (lightness: number) =>
  new Set(
    [180, 235, 302, 67].map((hue) => {
      const { r, g, b } = okhslColor(hue, 0.92, lightness);
      return hex([r, g, b].map(String));
    }),
  );
export function hiveCases(same: Same) {
  setCapabilities({ images: null, trueColor: true, hyperlinks: false });
  const { client } = wire(
    { cwd: process.cwd(), bin: "unused", args: ["--no-session"], env: {} },
    { send: () => "1", close() {}, async run() {} },
    {
      boot: { reloadStarted: 0, reloadId: undefined, incoming: undefined },
      scripted: true,
    },
  );
  client.ui.requestRender = () => {};
  const { terminal } = fakeTerminal();
  Object.assign(terminal, { columns: 100, rows: 40 });
  Object.defineProperty(client.ui, "terminal", { value: terminal });
  for (let i = 0; i < 120; i++) {
    const light = random(2) > 0;
    setPalette(light, tangerine);
    const options = randomSnapshot("t");
    const keys = [
      "b",
      ...Array.from({ length: random(8) }, () =>
        required("ljtamfzhk"[random(9)]),
      ),
      ...(random(2) ? [" "] : []),
    ];
    const host = inspectorHost(client.ui, () => {});
    const ui = host.select(options, () => {});
    if (ui && "handleInput" in ui) {
      ui.render(100);
      for (const key of keys) {
        ui.handleInput?.(key);
        ui.render(100);
      }
      const words = names(light ? 0.34 : 0.77);
      same(
        {
          ask: "hive",
          options,
          keys: keys.map((key) => (key === " " ? "space" : key)),
          light,
        },
        cells(ui.render(100), words),
      );
    }
  }
  setPalette(false, tangerine);
}
