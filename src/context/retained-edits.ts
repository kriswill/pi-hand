import { isDeepStrictEqual } from "node:util";
import type { CustomEntry } from "@earendil-works/pi-coding-agent";
import { kind, replayBash, resetDecision } from "./projection.ts";
import { imageTarget, replayImage } from "./image-edit.ts";
import type { ImageEdit } from "./image-edit.ts";
import type { Target } from "./batch.ts";
import type { Pair, Row } from "./inventory.ts";
import { field } from "../values.ts";

// readView validates final state, not the provenance of superseded records.
// Only attest a prefix for which every target is still independently verifiable.
function fresh(): Parameters<typeof replayBash>[1] {
  return { active: new Map(), manual: new Set(), groups: new Map() };
}
type Inputs = {
  replayOnly: ReadonlySet<string>;
  pairs: ReadonlyMap<string, Pair>;
  // Also of a turn that is not over: an edit of only the output needs no more than a
  // result that was there before it.
  live: (id: string) => Pair | undefined;
  positions: ReadonlyMap<string, number>;
  rows: ReadonlyMap<string, Row>;
  permits: (id: string) => boolean;
};
function verifier(inputs: Inputs) {
  const { pairs, live, positions, rows, permits, replayOnly } = inputs;
  const state = fresh();
  const images = new Map<string, ImageEdit>();
  function missingRestore(data: unknown) {
    const id = field(data, "id");
    return (
      field(data, "action") === "restore" &&
      field(data, "v") === 1 &&
      !(typeof id === "string" && state.active.has(id))
    );
  }
  // Made right after the output, or what takes such an edit back.
  function outputOnly(data: unknown) {
    const before = state.active.get(String(field(data, "id")));
    return (
      field(data, "output") === true ||
      (field(data, "action") === "restore" && before?.output === true)
    );
  }
  function attested(t: Target, only: boolean, end: number) {
    const p = only ? live(t.id) : pairs.get(t.id);
    return (
      p?.digest === t.digest &&
      permits(p.id) === true &&
      permits(p.result) === true &&
      (positions.get(p.result) ?? Infinity) < end
    );
  }
  function image(data: unknown, lastUser: number) {
    const t = replayImage(data, images);
    state.undo = undefined;
    const row = rows.get(t.id);
    return (
      !!row &&
      permits(t.id) === true &&
      (positions.get(t.id) ?? Infinity) < lastUser &&
      imageTarget(row, t.index, t.omit)?.digest === t.digest
    );
  }
  function verify(entry: CustomEntry, lastUser: number) {
    if (field(entry.data, "v") === 4) {
      return image(entry.data, lastUser);
    }
    if (missingRestore(entry.data)) {
      return false;
    }
    const only = outputOnly(entry.data);
    const end = only ? (positions.get(entry.id) ?? -1) : lastUser;
    state.undo = replayBash(entry, state);
    const targets = state.undo.v === 1 ? [state.undo] : state.undo.targets;
    if (!targets.every((t) => attested(t, only, end))) {
      return false;
    }
    // Only independent single-target transitions can continue. A group
    // touching a withheld target couples other decisions to that history.
    if (state.undo.v === 1 && replayOnly.has(state.undo.id)) {
      return "withhold";
    }
    return targets.every((t) => !replayOnly.has(t.id));
  }
  return verify;
}
export function editTrace(inputs: Inputs) {
  let verify = verifier(inputs),
    complete = true,
    recorded = false,
    known = true;
  function clear() {
    verify = verifier(inputs);
    recorded = false;
    complete = true;
    known = true;
  }
  function record(entry: CustomEntry, lastUser: number) {
    if (entry.customType !== kind) {
      return false;
    }
    if (isDeepStrictEqual(entry.data, resetDecision)) {
      const valid =
        known && complete && recorded && inputs.permits(entry.id) === true;
      clear();
      return valid;
    }
    if (!known || inputs.permits(entry.id) !== true) {
      known = false;
      return false;
    }
    try {
      const result = verify(entry, lastUser);
      if (result === "withhold") {
        complete = false;
        return false;
      }
      known = result;
      recorded = known;
      return known;
    } catch {
      known = false;
      return false;
    }
  }
  return { clear, record };
}
