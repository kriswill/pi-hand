import { expect, test } from "bun:test";
import { imageTarget } from "../src/context/image-edit.ts";
import { snapshot } from "../src/context/picker.ts";
import { kind, readView } from "../src/context/projection.ts";
import { bookmark, InspectorModel } from "../tui/inspector-model.ts";
import { state, stop, user } from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { required } from "./required.ts";

test("the hive and the list show the pictures of a message as attached", () => {
  const manager = state([{ ...user, content: [pixel, pixel] }, stop, user]);
  const titles = () => {
    const m = new InspectorModel(
      snapshot(context(), readView(manager), "t"),
      bookmark("t"),
    );
    const shown = () =>
      m.rows.flatMap((i) => {
        const e = required(m.snapshot.entries[i]);
        return e.picture ? [e.title] : [];
      });
    const list = shown();
    m.state.hive.toggle(m);
    return [list, shown()];
  };
  const both = ["PNG · 1×1 · 1 of 2", "PNG · 1×1 · 2 of 2"];
  expect(titles()).toEqual([both, both]);
  const [first] = readView(manager).rows;
  const data = imageTarget(required(first), 0, true);
  manager.append({ type: "custom", customType: kind, data });
  expect(titles()).toEqual([both, both]);
});
