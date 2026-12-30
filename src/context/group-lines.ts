// What one group of edits would do, for the plain pictx page.
import { groupEffect } from "./impact.ts";
import type { readView } from "./projection.ts";
import { evidence } from "./simple.ts";
import type { Access } from "./simple.ts";

// Only where the session accepts a group: an offered command must work.
export function groupLines(
  view: ReturnType<typeof readView>,
  access: Access,
  checkpoint: boolean,
) {
  const all = evidence(view);
  const unedited = all.slice(0, 6).filter((p) => !view.active.has(p.id));
  const [first, second] = unedited;
  if (!access.edit || !access.batches || !first || !second) {
    return [];
  }
  const { freed, resent } = groupEffect(view, unedited, checkpoint);
  const which =
    all.length > 6
      ? `the ${unedited.length} unedited results on this page only`
      : `all ${unedited.length} unedited results`;
  const example = JSON.stringify([first.id, [second.id, "what still matters"]]);
  return [
    `One group that omits ${which}: ${freed} tokens fewer in every later request, ${resent} sent again once`,
    `Run alone: pictx tidy ${example} · a string omits, a pair summarizes`,
  ];
}
