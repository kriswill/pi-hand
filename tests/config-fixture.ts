// Synthetic configuration trees. Never uses the caller's home or Pi profile.
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Access } from "../src/config/resolve.ts";

export function tree() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "config-")));
  chmodSync(root, 0o755);
  const at = (...path: Array<string>) => join(root, ...path);
  return {
    at,
    dir(...path: Array<string>) {
      mkdirSync(at(...path), { recursive: true, mode: 0o755 });
      return at(...path);
    },
    write(path: string, text: string, mode = 0o644) {
      mkdirSync(dirname(at(path)), { recursive: true, mode: 0o755 });
      writeFileSync(at(path), text);
      chmodSync(at(path), mode);
      return at(path);
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}

// Answers for the two questions the resolver asks, held in memory.
export function memory(trust: boolean | null = true) {
  const grants = new Map<string, string>();
  const access: Access & {
    trust: boolean | null;
    approve: (file: string, digest: string) => void;
    revoke: () => void;
  } = {
    trust,
    trusted: () => access.trust,
    approved: (file) => grants.get(file),
    approve: (file, digest) => void grants.set(file, digest),
    revoke: () => grants.clear(),
  };
  return access;
}
// Records dialogs and notices; answers in order, or refuses when none is left.
export function operator(...answers: Array<boolean>) {
  const asked: Array<string> = [],
    notes: Array<string> = [];
  return {
    asked,
    notes,
    note: (text: string) => void notes.push(text),
    confirm: async (_title: string, text: string) => {
      asked.push(text);
      return answers.shift() ?? false;
    },
  };
}
