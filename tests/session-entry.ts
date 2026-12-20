import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { field, isRecord } from "../src/values.ts";
// Fixtures intentionally replay minimal or malformed messages. Check their
// session envelopes, leaving payload validation to the projection under test.
function checkEntry(row: object): asserts row is SessionEntry {
  const type = field(row, "type");
  if (type === "message" && isRecord(field(row, "message"))) {
    return;
  }
  if (type === "custom" && typeof field(row, "customType") === "string") {
    return;
  }
  if (type === "context_edit" && typeof field(row, "targetId") === "string") {
    return;
  }
  if (
    type === "compaction" &&
    typeof field(row, "firstKeptEntryId") === "string" &&
    typeof field(row, "summary") === "string"
  ) {
    return;
  }
  throw Error(`Unexpected history fixture: ${type}`);
}
export function appender(entries: Array<SessionEntry>, prefix: string) {
  return (data: object) => {
    const row = {
      ...data,
      id: `${prefix}${entries.length}`,
      parentId: entries.at(-1)?.id ?? null,
      timestamp: new Date(0).toISOString(),
    };
    checkEntry(row);
    return entries.push(row);
  };
}
