// Deliberately do not load the experiment or register a replay policy.
import { expect, test } from "bun:test";
import { kind, readView, project } from "../src/context/projection.ts";
import { imageTarget } from "../src/context/image-edit.ts";
import { state, stop, user } from "./context-fixture.ts";
import { required } from "./required.ts";

test("hook details alone cannot change ordinary retained image replay", () => {
  const manager = state([
    {
      ...user,
      content: [{ type: "image", mimeType: "image/png", data: "AA==" }],
    },
    stop,
    user,
  ]);
  const data = required(
    imageTarget(required(readView(manager).rows[0]), 0, true),
  );
  manager.append({ type: "custom", customType: kind, data });
  expect(readView(manager).images.size).toBe(1);
  manager.append({
    type: "compaction",
    fromHook: true,
    details: { handWorking: 1 },
    summary: "unrelated",
    tokensBefore: 100,
    firstKeptEntryId: data.id,
  });
  const view = readView(manager);
  expect(view.images.size).toBe(0);
  expect(
    project(view, manager.buildSessionProjection().messages),
  ).toBeUndefined();
  expect(view.rows[1]?.message).toEqual({
    ...user,
    content: [{ type: "image", mimeType: "image/png", data: "AA==" }],
  });
});
