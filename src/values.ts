// JSON.parse and external callbacks return untyped values. Validate each field
// at its point of use, rather than claiming an entire interface on receipt.
export function isRecord(value: unknown): value is object {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function field(value: unknown, key: string) {
  if (isRecord(value)) {
    const item: unknown = Object.getOwnPropertyDescriptor(value, key)?.value;
    if (
      typeof item === "string" ||
      typeof item === "number" ||
      typeof item === "boolean" ||
      typeof item === "object"
    ) {
      return item;
    }
  }
  return undefined;
}
export type Json = string | number | boolean | null | JsonObject | Array<Json>;
export interface JsonObject {
  [key: string]: Json | undefined;
}
// Only use after JSON.parse, which already guarantees JSON-valued children.
function parsedObject(value: unknown): value is JsonObject {
  return isRecord(value);
}
export function objectJSON(text: string) {
  const value: unknown = JSON.parse(text);
  if (!parsedObject(value)) {
    throw Error("Expected a JSON object");
  }
  return value;
}
export function present<T>(value: T | null | undefined): T {
  if (value === undefined || value === null) {
    throw Error("Missing required value");
  }
  return value;
}
export function size(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return bytes < 1_048_576
    ? `${(bytes / 1024).toFixed(1)} KiB`
    : `${(bytes / 1_048_576).toFixed(1)} MiB`;
}
