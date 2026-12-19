import { resolve } from "node:path";

// Defined only by the native build. The shim supplies absolute paths, never
// discovered from the user's working directory or PATH.
declare const PI_HAND_COMPILED: boolean;
export const compiled =
  typeof PI_HAND_COMPILED !== "undefined" && PI_HAND_COMPILED;
export const root = compiled
  ? process.argv[2]!
  : resolve(import.meta.dirname, "..");
export const peerAgent = compiled ? process.argv[5]! : undefined;
export const peerTui = compiled ? process.argv[6]! : undefined;
export const interpreter = compiled ? process.argv[3]! : process.execPath;
export const usesBun = compiled
  ? process.argv[4] === "bun"
  : typeof Bun !== "undefined";
