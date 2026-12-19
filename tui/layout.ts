import { resolve } from "node:path";

export const root = resolve(import.meta.dirname, "..");
export const usesBun = typeof Bun !== "undefined";
