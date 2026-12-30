// The group of edits that the plain pictx page proposes, and its order.
import { size } from "../values.ts";
import { tidyLimit } from "./batch.ts";
import { groupEffect } from "./impact.ts";
import { large } from "./locked.ts";
import type { readView } from "./projection.ts";
import { evidence } from "./simple.ts";
import type { Access } from "./simple.ts";

type View = ReturnType<typeof readView>;
// Only where the session accepts a group: an offered command must work.
export const offersGroup = (access: Access) => access.edit && access.batches;
// Newest first among equal sizes, as in pictx list largest.
function bySize(view: View) {
  const all = evidence(view)
    .toReversed()
    .sort((a, b) => b.bytes - a.bytes);
  return {
    unedited: all.filter((p) => !view.active.has(p.id)),
    edited: all.filter((p) => view.active.has(p.id)),
  };
}
export function plainOrder(view: View) {
  const { unedited, edited } = bySize(view);
  return {
    title: edited.length ? "unedited first, largest first" : "largest first",
    page: 1,
    entries: [...unedited, ...edited],
    // No list command continues this order past edited results: start over.
    next: edited.length ? "pictx list largest" : "pictx list largest 2",
  };
}
export function groupLines(view: View, access: Access, checkpoint: boolean) {
  const all = bySize(view).unedited.filter((p) => p.bytes >= large);
  if (!offersGroup(access) || all.length < 2) {
    return [];
  }
  const group = all.slice(0, tidyLimit);
  const { freed, resent, pays } = groupEffect(view, group, checkpoint);
  const which =
    group.length < all.length
      ? `${group.length} largest of ${all.length}`
      : `${group.length}`;
  const verdict =
    pays === undefined ? "" : pays ? " pays" : " does not pay yet";
  const effect = `This group${verdict}: omitting the ${which} unedited results of ${size(large)} or more · ${freed} tokens fewer in every later request, ${resent} sent again once`;
  if (pays === false) {
    return [effect];
  }
  const ids = JSON.stringify(group.map((p) => p.id));
  return [
    effect,
    `Run alone: pictx tidy ${ids} · leave out results still needed · ["ID","what still matters"] in place of "ID" keeps facts`,
  ];
}
