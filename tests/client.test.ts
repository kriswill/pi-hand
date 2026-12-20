import { required } from "./required.ts";
import { monochrome } from "../tui/activity.ts";
import { expect, test } from "bun:test";
import { PhotonImage } from "@silvia-odwyer/photon-node";
import {
  getCellDimensions,
  setCellDimensions,
  getCapabilities,
  setCapabilities,
  TuiAltScreen,
  VStack,
} from "@earendil-works/pi-tui";
import type { Terminal } from "@earendil-works/pi-tui";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
  Conversation,
  ConversationViewport,
  image,
  lines,
  paint,
  transcriptImage,
} from "../tui/view.ts";
import { options } from "../tui/options.ts";

const noop = () => {};

const pixel = {
  type: "image" as const,
  mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};

function png(width: number, height: number) {
  const source = new PhotonImage(
    new Uint8Array(width * height * 4).fill(255),
    width,
    height,
  );
  try {
    return {
      ...pixel,
      data: Buffer.from(source.get_bytes()).toString("base64"),
    };
  } finally {
    source.free();
  }
}
const square = png(1024, 1024);

test("Pi image component emits graphics for Kitty and iTerm2, dimensions elsewhere", () => {
  const caps = getCapabilities();
  try {
    for (const images of ["kitty", "iterm2"] as const) {
      setCapabilities({ ...caps, images });
      const rows = image(pixel).render(80);
      const framed = transcriptImage(pixel).render(84);
      expect(framed).toHaveLength(1);
      expect(rows).toHaveLength(1);
      if (images === "kitty") {
        expect(rows[0]).not.toMatch(/,[cr]=/);
      } else {
        expect(rows[0]).toContain("width=1px");
      }
      expect(
        framed.every((row) => row.startsWith(paint("dim", " │") + "  ")),
      ).toBe(true);
      expect(framed.join("")).toContain(
        images === "kitty" ? "\u001b_G" : "\u001b]1337;File=",
      );
      expect(rows.join("")).toContain(
        images === "kitty" ? "\u001b_G" : "\u001b]1337;File=",
      );
    }
    setCapabilities({ ...caps, images: null });
    expect(transcriptImage(pixel).render(80).join("")).toContain("1x1");
  } finally {
    setCapabilities(caps);
  }
});

test("native placements reserve partial cells without magnifying the source, even after resize", () => {
  const caps = getCapabilities(),
    cell = getCellDimensions();
  try {
    setCapabilities({ ...caps, images: "kitty" });
    setCellDimensions({ widthPx: 10, heightPx: 20 });
    const picture = png(203, 91);
    const preview = transcriptImage(picture, false, () => 50);
    for (const width of [120, 20, 120]) {
      const frame = preview.render(width);
      if (width === 20) {
        expect(frame[0]).toContain("c=14,");
      } else {
        expect(frame).toHaveLength(5);
        expect(frame[0]).not.toMatch(/,[cr]=/);
        expect(frame[0]).toContain("f=100");
      }
    }
    expect(image(png(1000, 1)).render(42)[0]).toContain(",c=40,i=");
    expect(image(png(1, 1000)).render(42)[0]).toContain(",r=6,i=");
    setCellDimensions({ widthPx: 8, heightPx: 16 });
    expect(preview.render(120)).toHaveLength(6);
    expect(image(picture).render(80)[0]).not.toMatch(/,[cr]=/);
  } finally {
    setCellDimensions(cell);
    setCapabilities(caps);
  }
});

test("transcript graphics follow the allocated chat area, including height-only changes", () => {
  initTheme("dark");
  const caps = getCapabilities();
  try {
    for (const images of ["kitty", "iterm2"] as const) {
      setCapabilities({ ...caps, images });
      let redraws = 0;
      const chat = new Conversation(() => redraws++);
      const viewport = new ConversationViewport(chat);
      const resize = (rows: number) =>
        viewport.updateLayout(100, rows, () => {});
      resize(48);
      chat.picture(square);
      const large = viewport.render(102);
      expect(large.length).toBe(47);
      if (images === "kitty") {
        expect(large.join("")).toContain("c=94,r=47");
      }
      resize(12);
      expect(viewport.render(102)).toHaveLength(11);
      resize(12);
      expect(redraws).toBe(1);
      resize(48);
      expect(viewport.render(102)).toHaveLength(47);
      expect(viewport.render(30).length).toBeLessThan(15);
      expect(viewport.render(5)).toHaveLength(0);
      resize(1);
      expect(viewport.render(102)).toHaveLength(1);
      expect(image(square, 6).render(102)).toHaveLength(6);
      chat.clear();
      resize(32);
      expect(redraws).toBe(3);
    }
  } finally {
    setCapabilities(caps);
  }
});

test("client honors Pi selection flags and does not accept mode changes or implicit trust", () => {
  const args = [
    "--tools",
    "read",
    "--no-session",
    "--no-mcp",
    "--hand-strategy",
    "pressure-aware",
  ];
  expect(() => options(["--hand-strategy", "invalid"])).toThrow(
    /size-aware, adaptive/,
  );
  expect(options(args).args).toEqual(args);
  expect(options(["--hand-batch"]).args).toEqual(["--hand-batch"]);
  expect(() => options(["--hand-review-v1"])).toThrow();
  for (const mode of ["adaptive", "size-aware"]) {
    expect(options(["--hand-strategy", mode]).args).toEqual([
      "--hand-strategy",
      mode,
    ]);
  }
  for (const flag of ["--mode", "--approve", "--demo", "--model"]) {
    expect(() => options([flag])).toThrow();
  }
});

test("standalone telemetry defaults on and accepts an explicit launch opt-out", () => {
  expect(options([]).telemetry).toBe(true);
  expect(options(["--hand-telemetry"]).telemetry).toBe(true);
  const disabled = options(["--no-hand-telemetry", "--no-tools"]);
  expect(disabled.telemetry).toBe(false);
  expect(disabled.args).toEqual(["--no-tools"]);
  for (const flags of [
    ["--hand-telemetry", "--no-hand-telemetry"],
    ["--no-hand-telemetry", "--hand-telemetry"],
  ]) {
    expect(() => options(flags)).toThrow(/only one/);
  }
});

function fakeTerminal() {
  let output = "";
  const terminal = {
    columns: 102,
    rows: 52,
    kittyProtocolActive: false,
    write(data) {
      output += data;
    },
    start: noop,
    stop: noop,
    drainInput: async () => {},
    moveBy: noop,
    hideCursor: noop,
    showCursor: noop,
    clearLine: noop,
    clearFromCursor: noop,
    clearScreen: noop,
    setTitle: noop,
    setProgress: noop,
    setProgramStatus: noop,
  } satisfies Terminal;
  return {
    terminal,
    output: () => output,
    reset: () => {
      output = "";
    },
  };
}

test("Kitty crops the actual padded display bitmap at native resolution when scrolling", () => {
  const caps = getCapabilities(),
    cell = getCellDimensions();
  const { terminal, output, reset } = fakeTerminal();
  terminal.columns = 40;
  terminal.rows = 10;
  setCapabilities({ ...caps, images: "kitty" });
  setCellDimensions({ widthPx: 10, heightPx: 20 });
  const ui = new TuiAltScreen(terminal);
  const chat = new Conversation(() => ui.requestRender());
  const viewport = new ConversationViewport(chat);
  const picture = png(203, 81);
  chat.picture(picture);
  chat.addChild(lines(() => Array<string>(20).fill("tail")));
  ui.setLayoutRoot(viewport);
  try {
    ui.start();
    ui.renderNow();
    ui.renderNow();
    viewport.scrollTo(0);
    ui.renderNow();
    const data = required(
      // eslint-disable-next-line no-control-regex -- Kitty APC packets start and end with ESC sequences.
      required(/\u001b_Ga=T,[^;]+;([^\u001b]+)/.exec(output()))[1],
    );
    const preview = PhotonImage.new_from_byteslice(Buffer.from(data, "base64"));
    try {
      expect(preview.get_width()).toBe(203);
      expect(preview.get_height()).toBe(100);
      const pixels = preview.get_raw_pixels();
      expect(pixels[203 * 81 * 4 - 1]).toBe(255);
      expect(pixels.slice(203 * 81 * 4).every((v) => v === 0)).toBe(true);
    } finally {
      preview.free();
    }
    for (const offset of [1, 4]) {
      reset();
      viewport.scrollTo(offset);
      ui.renderNow();
      expect(output()).toContain(
        `y=${offset * 20},h=${100 - offset * 20},r=${5 - offset}`,
      );
    }
  } finally {
    ui.stop();
    setCellDimensions(cell);
    setCapabilities(caps);
  }
});

test("Pi alternate screen disables iTerm2 graphics and renders a label", () => {
  const caps = getCapabilities();
  const { terminal, output } = fakeTerminal();
  setCapabilities({ ...caps, images: "iterm2" });
  const ui = new TuiAltScreen(terminal);
  const chat = new Conversation(() => ui.requestRender());
  ui.setLayoutRoot(new ConversationViewport(chat));
  try {
    ui.start();
    chat.picture(square);
    ui.renderNow();
    expect(getCapabilities().images).toBeNull();
    expect(ui.getScreenLines().join("")).toContain("image/png");
    expect(output()).not.toContain("\u001b]1337;File=");
  } finally {
    ui.stop();
    setCapabilities(caps);
  }
});

test("image reflow keeps the reader anchored when the editor or terminal resizes", () => {
  const caps = getCapabilities();
  const { terminal } = fakeTerminal();
  setCapabilities({ ...caps, images: "kitty" });
  const ui = new TuiAltScreen(terminal);
  const chat = new Conversation(() => ui.requestRender());
  const viewport = new ConversationViewport(chat);
  let editorRows = 4;
  chat.picture(square);
  chat.picture(square);
  chat.addChild(lines(() => Array.from({ length: 60 }, (_, i) => `text ${i}`)));
  imageLayout(ui, viewport, () => editorRows);
  const check = anchorCheck(ui, viewport);
  try {
    ui.start();
    ui.renderNow();
    ui.renderNow();
    viewport.scrollBy(-3);
    check();
    editorRows = 9;
    check();
    chat.addChild(lines(() => ["new message"]));
    check();
    editorRows = 4;
    check();
    terminal.rows = 20;
    check();
    terminal.rows = 52;
    check();
    terminal.columns = 60;
    check();
    viewport.scrollToEnd();
    ui.renderNow();
    expect(viewport.isFollowingEnd).toBe(true);
    expect(ui.getScreenLines()[47]).toContain("new message");

    // A taller first frame can temporarily fit the entire old transcript.
    // The second image starts at row 15, then row 47 after remeasurement.
    terminal.columns = 102;
    terminal.rows = 20;
    chat.clear();
    chat.picture(square);
    chat.picture(square);
    chat.addChild(lines(() => Array<string>(10).fill("tail")));
    ui.renderNow();
    ui.renderNow();
    viewport.scrollTo(17);
    terminal.rows = 52;
    ui.renderNow();
    expect(viewport.scrollTop).toBe(0);
    expect(viewport.isFollowingEnd).toBe(false);
    ui.renderNow();
    expect(viewport.scrollTop).toBe(49);
    expect(viewport.isFollowingEnd).toBe(false);
  } finally {
    ui.stop();
    setCapabilities(caps);
  }
});

test("Pi corrects scroll bounds on the requested second frame and clears Kitty placements", async () => {
  initTheme("dark");
  const caps = getCapabilities();
  const { terminal, output, reset } = fakeTerminal();
  setCapabilities({ ...caps, images: "kitty" });
  const ui = new TuiAltScreen(terminal);
  let editorRows = 4,
    redraws = 0;
  const chat = new Conversation(() => {
    redraws++;
    ui.requestRender();
  });
  const viewport = new ConversationViewport(chat);
  chat.addChild(lines(() => Array<string>(60).fill("earlier messages")));
  chat.picture(square);
  imageLayout(ui, viewport, () => editorRows);
  async function resize(rows: number, editor: number) {
    reset();
    terminal.rows = rows;
    editorRows = editor;
    const before = redraws;
    ui.renderNow(); // Pi first measures the image using the previous allocation.
    expect(viewport.scrollTop).not.toBe(59);
    const deadline = Date.now() + 1000;
    while (viewport.scrollTop !== 59 && Date.now() < deadline) {
      await Bun.sleep(5);
    }
    expect(viewport.scrollTop).toBe(59); // one preceding row, then the whole image
    expect(viewport.viewportHeight).toBe(rows - editor);
    expect(viewport.isFollowingEnd).toBe(true);
    expect(redraws).toBe(before + 1);
    expect(ui.getScreenLines()[0]).toContain("earlier messages");
    expect(ui.getScreenLines()[rows - editor]).toContain("editor");
    const height = rows - editor - 1;
    expect(output()).toContain(`c=${height * 2},r=${height},`);
    expect(output()).toContain("\u001b_Ga=d,d=a,");
  }
  try {
    ui.start();
    expect(viewport.render(102)).toHaveLength(75);
    await resize(52, 4);
    await resize(22, 4);
    await resize(22, 9);
    await resize(52, 9);
    reset();
    chat.clear();
    ui.renderNow();
    expect(viewport.scrollTop).toBe(0);
    expect(output()).toContain("\u001b_Ga=d,d=a,");
    chat.picture(square);
    ui.renderNow();
    expect(output()).toContain("c=84,r=42,");
  } finally {
    ui.stop();
    setCapabilities(caps);
  }
  expect(output()).toContain("\u001b_Ga=d,d=A,");
});

test.skipIf(monochrome)(
  "PNG text fallback resizes at fixed width through the conversation",
  () => {
    initTheme("dark");
    const caps = getCapabilities();
    try {
      setCapabilities({ ...caps, images: null, trueColor: true });
      // Demo mode enables the Windows Terminal fallback on every platform.
      const chat = new Conversation(() => {}, true);
      chat.picture(square);
      for (const rows of [21, 8, 21]) {
        chat.setViewportHeight(rows);
        const frame = chat.render(160);
        expect(frame).toHaveLength(rows - 1);
        expect(frame[0]).toContain("▀");
      }
    } finally {
      setCapabilities(caps);
    }
  },
);

function imageLayout(
  ui: TuiAltScreen,
  viewport: ConversationViewport,
  rows: () => number,
) {
  ui.setLayoutRoot(
    new VStack([
      { component: viewport, grow: 1, basis: 0 },
      { component: lines(() => Array<string>(rows()).fill("editor")) },
    ]),
  );
}

function anchorCheck(ui: TuiAltScreen, viewport: ConversationViewport) {
  return () => {
    ui.renderNow();
    ui.renderNow();
    expect(ui.getScreenLines()[0]).toContain("text 9");
    expect(viewport.isFollowingEnd).toBe(false);
  };
}
