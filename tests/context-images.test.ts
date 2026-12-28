import { PhotonImage } from "@silvia-odwyer/photon-node";
import {
  getCapabilities,
  getCellDimensions,
  setCellDimensions,
  setCapabilities,
  visibleWidth,
  TuiAltScreen,
} from "@earendil-works/pi-tui";
import { transcriptImage, centeredPicture } from "../tui/view-images.ts";
import { Inspector } from "../tui/inspector.ts";
import { fakeTerminal } from "./fake-terminal.ts";
import { imageTarget } from "../src/context/image-edit.ts";
import { spyOn, expect, test } from "bun:test";
import { assistant, result, state, user, stop } from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { kind, readView, project } from "../src/context/projection.ts";
import { pickContext, snapshot } from "../src/context/picker.ts";
import { required } from "./required.ts";
import { InspectorModel, bookmark } from "../tui/inspector-model.ts";
import { InspectorView } from "../tui/inspector-view.ts";
const data =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const pic = { type: "image" as const, mimeType: "image/png", data };
test("individual image omission retains text, siblings and history; restore returns original", async () => {
  const text = { type: "text" as const, text: "Look" };
  const msg = { ...user, content: [text, pic, pic] };
  const s = state([msg, stop, user, stop]);
  const ctx = context({ ui: { select: async () => "d:4" } });
  const view = readView(s);
  const model = new InspectorModel(snapshot(ctx, view, "t"), bookmark("t"));
  model.filter(3);
  expect(model.entry).toBeUndefined();
  model.select(0);
  expect(model.rows).toHaveLength(2);
  expect(model.entry?.bytes).toBe(Buffer.from(data, "base64").length);
  expect(new InspectorView().render(model, 110, 30).join("\n")).toContain(
    "PNG · 1×1",
  );
  const decision = required(
    await pickContext(
      ctx,
      view,
      () => true,
      "t",
      () => {},
    ),
  );
  s.append({ type: "custom", customType: kind, data: decision });
  const updated = readView(s);
  const messages = view.rows.map((r) => r.message);
  expect(project(updated, messages)?.messages[0]).toMatchObject({
    content: [text, { type: "text", text: "[Image omitted by user]" }, pic],
  });
  expect(msg.content).toEqual([text, pic, pic]);
  s.append({
    type: "custom",
    customType: kind,
    data: required(updated.imageUndo),
  });
  expect(project(readView(s), messages)).toBeUndefined();
  expect(
    snapshot(ctx, readView(state([msg])), "t").entries.every((e) => !e.actions),
  ).toBe(true);
});

function screenshot(width = 2000, height = 928) {
  const source = new PhotonImage(
    new Uint8Array(width * height * 4).fill(222),
    width,
    height,
  );
  try {
    return {
      ...pic,
      mimeType: "image/jpeg",
      data: Buffer.from(source.get_bytes_jpeg(85)).toString("base64"),
    };
  } finally {
    source.free();
  }
}
test("saved JPEG screenshots emit actual PNG graphics inside both Kitty inspector layouts", () => {
  const caps = getCapabilities(),
    cell = getCellDimensions();
  const { terminal, output, reset } = fakeTerminal();
  terminal.columns = 136;
  terminal.rows = 42;
  setCapabilities({ ...caps, images: "kitty" });
  const ui = new TuiAltScreen(terminal);
  try {
    setCellDimensions({ widthPx: 10, heightPx: 20 });
    const jpeg = screenshot();

    const model = new InspectorModel(
      snapshot(context(), readView(state([{ ...user, content: [jpeg] }])), "t"),
      bookmark("t"),
    );
    model.filter(3);
    expect(model.entry).toBeUndefined();
    model.select(0);
    const inspector = new Inspector(ui, model, () => {});
    ui.setLayoutRoot(inspector);
    ui.start();
    for (const expanded of [false, true]) {
      reset();
      if (expanded) {
        inspector.handleInput("\r");
      }
      ui.renderNow();
      expect(model.state.expanded).toBe(expanded);
      expect(output().includes(";iVBORw0KGgo")).toBe(true);
      const rows = inspector.render(136);
      const line = required(rows.find((row) => row.includes("\u001b_Ga=T,")));
      expect(line.includes(";iVBORw0KGgo")).toBe(true);
      expect(visibleWidth(line)).toBe(136);
      expect(line.includes(expanded ? ",c=131,r=30," : ",c=81,r=19,")).toBe(
        true,
      );
      expect(rows.indexOf(line)).toBe(expanded ? 7 : 13);
      expect(model.entry?.picture).toEqual(jpeg);
    }
  } finally {
    ui.stop();
    setCellDimensions(cell);
    setCapabilities(caps);
  }
});

test("portrait previews center horizontally and small images stay at native size", () => {
  const caps = getCapabilities(),
    cell = getCellDimensions();
  try {
    setCapabilities({ ...caps, images: "kitty" });
    setCellDimensions({ widthPx: 10, heightPx: 20 });
    const tall = centeredPicture(screenshot(500, 2000), 81, 31)();
    expect(required(tall[0]).indexOf("\u001b_G")).toBe(32);
    expect(required(tall[0]).includes(",c=16,r=31,")).toBe(true);
    const small = centeredPicture(screenshot(80, 40), 81, 31)();
    const line = required(small[14]);
    expect(line.indexOf("\u001b_G")).toBe(36);
    expect(line.includes(",c=")).toBe(false);
    expect(line.includes(",r=")).toBe(false);
  } finally {
    setCellDimensions(cell);
    setCapabilities(caps);
  }
});

test("restored images cannot invalidate other edits after a native replacement", () => {
  const s = state([
    { ...user, content: [pic] },
    assistant,
    result,
    stop,
    user,
    stop,
  ]);
  const view = readView(s);
  const image = required(imageTarget(required(view.rows[0]), 0, true));
  const pair = required(view.pairs.get("id-1"));
  const save = (data: object) =>
    s.append({ type: "custom", customType: kind, data });
  save({ v: 1, id: pair.id, digest: pair.digest, action: "exclude" });
  save(image);
  save({ ...image, omit: false });
  s.append({
    type: "context_edit",
    targetId: image.id,
    replacement: { content: "native" },
  });
  const after = readView(s);
  expect(after.imageUndo).toBeUndefined();
  expect(after.images.size).toBe(0);
  expect(
    project(after, s.buildSessionProjection().messages)?.messages.map(
      (m) => m.role,
    ),
  ).toEqual(["user", "assistant", "user", "assistant"]);
});
test("active image edits require matching digests and older originals", () => {
  for (const change of ["digest", "native", "latest", "invalid", "restore"]) {
    const s = state([
      { ...user, content: [pic] },
      stop,
      ...(change === "latest" ? [] : [user]),
    ]);
    const image = required(imageTarget(required(readView(s).rows[0]), 0, true));
    const digest =
      change === "digest"
        ? "0".repeat(64)
        : change === "invalid"
          ? "no"
          : image.digest;
    s.append({
      type: "custom",
      customType: kind,
      data: { ...image, digest, omit: change !== "restore" },
    });
    if (change === "native") {
      s.append({
        type: "context_edit",
        targetId: image.id,
        replacement: { content: "native" },
      });
    }
    expect(() => readView(s)).toThrow(/image/);
  }
});
test("transcript JPEG decoding is reused when editor height changes", async () => {
  const blood = await import("../tui/blood.ts");
  const caps = getCapabilities();
  const decode = spyOn(blood, "hand");
  try {
    setCapabilities({ ...caps, images: "kitty" });
    let height = 14;
    const preview = transcriptImage(screenshot(), false, () => height);
    for (height of [14, 13, 14]) {
      expect(preview.render(80).join("").includes(";iVBORw0KGgo")).toBe(true);
    }
    expect(decode).toHaveBeenCalledTimes(1);
  } finally {
    decode.mockRestore();
    setCapabilities(caps);
  }
});
