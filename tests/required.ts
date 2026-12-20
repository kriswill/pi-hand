import { objectJSON } from "../src/values.ts";
import assert from "node:assert/strict";

// A missing fixture request, message or session is a failed expectation, not
// permission to continue with an unchecked value. Keep false, zero and ''.
export function required<T>(value: T | null | undefined): T {
  assert.ok(
    value !== undefined && value !== null,
    "Expected fixture value to be present",
  );
  return value;
}

export function sessionId(line: string) {
  const { id } = objectJSON(line);
  assert.ok(typeof id === "string" && id.length > 0);
  return id;
}
export function catalogRow(line: string) {
  const row = objectJSON(line);
  const { id, description, bytes } = row;
  assert.ok(
    typeof id === "string" &&
      typeof description === "string" &&
      typeof bytes === "number",
  );
  // Replay compares serialized rows including uninspected keys and their order.
  return { ...row, id, description, bytes };
}
