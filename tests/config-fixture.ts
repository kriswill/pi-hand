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
