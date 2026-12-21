import { objectJSON } from "../src/values.ts";
import { randomUUID } from "node:crypto";
import {
  lstatSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
export function readPreference(path: string) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 8192) {
      return;
    }
    return objectJSON(readFileSync(path, "utf8"));
  } catch {
    /* absent or unreadable: use defaults */
  }
  return undefined;
}
export function savePreference(path: string, data: string) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, data, { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
    return true;
  } catch {
    try {
      rmSync(temp, { force: true });
    } catch {
      /* best effort */
    }
    return false;
  }
}
