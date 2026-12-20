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
