// What blootty answers to `{"do":"frame"}`: all of a screen at one moment. And a picture of
// it, which a browser without a window draws, with colours, fonts and pictures.
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Json, JsonObject } from "../src/values.ts";

type RGB = readonly [number, number, number];
type Run = {
  at: number;
  /** One for each cell. The second half of a wide character has none. */
  texts: Array<string>;
  fg: RGB | undefined;
  bg: RGB | undefined;
  marks: Array<string>;
};
/** A picture: where, how large, and which part of its file, in pixels. */
export type Placed = {
  id: number;
  col: number;
  row: number;
  width: number;
  height: number;
  source: Array<number>;
  file: Array<number>;
};
export type Frame = {
  cols: number;
  rows: number;
  cell: { width: number; height: number };
  cells: Array<Array<Run>>;
  pictures: Array<Placed>;
  /** In Base64, by the number of the picture. */
  files: Map<number, string>;
};

function wrong(what: string): never {
  throw Error(`blootty answered a frame without ${what}`);
}
function list(value: Json | undefined, what: string) {
  return Array.isArray(value) ? value : wrong(what);
}
function records(value: Json | undefined, what: string) {
  return list(value, what).map((one): JsonObject =>
    typeof one === "object" && one !== null && !Array.isArray(one)
      ? one
      : wrong(what),
  );
}
function number(value: Json | undefined, what: string) {
  return typeof value === "number" ? value : wrong(what);
}
function numbers(value: Json | undefined, count: number, what: string) {
  const all = list(value, what).map((one) => number(one, what));
  return all.length === count ? all : wrong(what);
}
function color(value: Json | undefined): RGB | undefined {
  if (value === null) {
    return undefined;
  }
  const [red = 0, green = 0, blue = 0] = numbers(value, 3, "a colour");
  return [red, green, blue];
}
export function readFrame(answer: JsonObject): Frame {
  const [width = 0, height = 0] = numbers(answer.cell, 2, "the size of a cell");
  return {
    cols: number(answer.cols, "columns"),
    rows: number(answer.rows, "rows"),
    cell: { width, height },
    cells: list(answer.cells, "cells").map((row) =>
      records(row, "a row").map((run) => ({
        at: number(run.at, "a column"),
        texts: list(run.text, "text").map(String),
        fg: color(run.fg),
        bg: color(run.bg),
        marks: list(run.marks, "marks").map(String),
      })),
    ),
    pictures: records(answer.pictures, "pictures").map((p) => ({
      id: number(p.id, "a picture"),
      col: number(p.col, "a picture"),
      row: number(p.row, "a picture"),
      width: number(p.width, "a picture"),
      height: number(p.height, "a picture"),
      source: numbers(p.source, 4, "a picture"),
      file: numbers(p.file, 2, "a picture"),
    })),
    files: new Map(
      records(answer.files, "files").map((f) => [
        number(f.id, "a file"),
        typeof f.png === "string" ? f.png : wrong("a file"),
      ]),
    ),
  };
}

const paper: RGB = [14, 14, 14];
const pen: RGB = [218, 218, 218];
const css = (rgb: RGB) => `rgb(${rgb.join()})`;
const box = (x: number, y: number, width: number, height: number) =>
  `left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
const looks = new Map([
  ["bold", "font-weight:700"],
  ["italic", "font-style:italic"],
  ["faint", "opacity:.5"],
  ["underline", "text-decoration:underline"],
  ["strike", "text-decoration:line-through"],
]);

function drawnRun({ cell }: Frame, run: Run, row: number) {
  const { at, texts, fg = pen, bg, marks } = run;
  const [front, back] = marks.includes("inverse")
    ? [bg ?? paper, fg]
    : [fg, bg];
  const look = [
    `color:${css(front)}`,
    ...marks.flatMap((mark) => looks.get(mark) ?? []),
  ].join(";");
  const top = row * cell.height;
  const letters = texts.map((text, i) => {
    if (!text.trim() || marks.includes("hidden")) {
      return "";
    }
    const place = box(
      (at + i) * cell.width,
      top,
      cell.width * (texts[i + 1] === "" ? 2 : 1),
      cell.height,
    );
    // Lines between cells would show gaps.
    const wider = /^[─-╿]$/u.test(text) ? ";transform:scale(1.03)" : "";
    return `<i style="${place};${look}${wider}">${Bun.escapeHTML(text)}</i>`;
  });
  const whole = box(
    at * cell.width,
    top,
    texts.length * cell.width,
    cell.height,
  );
  return {
    ground: back ? `<i style="${whole};background:${css(back)}"></i>` : "",
    text: letters.join(""),
  };
}
function drawnPicture({ cell, files }: Frame, p: Placed) {
  const [x = 0, y = 0, width = 1, height = 1] = p.source;
  const [fileWidth = 0, fileHeight = 0] = p.file;
  const [across, down] = [p.width / width, p.height / height];
  const whole = box(
    -x * across,
    -y * down,
    fileWidth * across,
    fileHeight * down,
  );
  return `<div style="${box(p.col * cell.width, p.row * cell.height, p.width, p.height)}"><img style="${whole}" src="data:image/png;base64,${files.get(p.id) ?? ""}"></div>`;
}
/** The screen as a page that loads nothing. */
export function page(frame: Frame) {
  const runs = frame.cells.flatMap((row, y) =>
    row.map((run) => drawnRun(frame, run, y)),
  );
  const { height } = frame.cell;
  // A letter can reach over the ground of the next cell.
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{margin:0;background:${css(paper)};font:${height * 0.75}px/${height}px "JetBrains Mono","JetBrainsMono Nerd Font",Menlo,"DejaVu Sans Mono",monospace}i,div,img{position:absolute;white-space:pre;font-style:normal}div{overflow:hidden}</style>${runs.map((run) => run.ground).join("")}${runs.map((run) => run.text).join("")}${frame.pictures.map((p) => drawnPicture(frame, p)).join("")}`;
}

export function browser() {
  return [
    process.env.CHROME_PATH,
    "/Applications/Helium.app/Contents/MacOS/Helium",
    Bun.which("chromium"),
  ].find((path) => path && existsSync(path));
}
const LONGEST = 2000;
/** The frame as a PNG, twice as large if that is still easy to look at. */
export async function draw(frame: Frame, signal?: AbortSignal) {
  const program = browser();
  if (!program) {
    throw Error("Set CHROME_PATH to a browser based on Chromium");
  }
  const width = frame.cols * frame.cell.width;
  const height = frame.rows * frame.cell.height;
  const scale = Math.max(width, height) * 2 <= LONGEST ? 2 : 1;
  const work = mkdtempSync(join(tmpdir(), "hand-photo-"));
  try {
    const file = join(work, "page.html");
    const out = join(work, "photo.png");
    writeFileSync(file, page(frame));
    const run = Bun.spawn(
      [
        program,
        "--headless=new",
        "--use-mock-keychain",
        `--user-data-dir=${join(work, "profile")}`,
        "--hide-scrollbars",
        `--force-device-scale-factor=${scale}`,
        `--window-size=${width},${height}`,
        `--screenshot=${out}`,
        pathToFileURL(file).href,
      ],
      { stdout: "ignore", stderr: "ignore", timeout: 30_000, signal },
    );
    await run.exited;
    signal?.throwIfAborted();
    if (!existsSync(out)) {
      throw Error("The browser wrote no picture");
    }
    return readFileSync(out);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  }
}
