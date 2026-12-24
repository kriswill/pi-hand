// Personal machine state: project approvals and delivered reminder levels.
// Never beside a configuration file, in a checkout or in a project.
import {
  closeSync,
  mkdirSync,
  openSync,
  realpathSync,
  renameSync,
  writeFileSync,
  readFileSync,
  lstatSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { checkOwned, ConfigProblem, sha256 } from "./file.ts";
import { currentHost, repository, stateHome } from "./source.ts";
import { field } from "../values.ts";

export function personalState(host = currentHost()) {
  function directory(name: string, create: boolean) {
    const home = stateHome(host);
    if (!home) {
      throw new ConfigProblem("no personal state directory");
    }
    if (create) {
      mkdirSync(dirname(home), { recursive: true, mode: 0o700 });
    }
    const base = realpathSync(dirname(home));
    // Some people keep their whole home in Git. Any other checkout is a project.
    const owner = repository(base);
    if (owner && owner !== realpathSync(host.home)) {
      throw new ConfigProblem("the personal state directory is in a project");
    }
    const dir = join(base, basename(home), name);
    if (create) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    checkOwned(dir, base, host.platform);
    return dir;
  }
  const record = (file: string, create = false) =>
    join(directory("approvals", create), sha256(file));
  return {
    // The digest of the last approved contents at this exact path.
    approved(file: string) {
      try {
        const path = record(file),
          s = lstatSync(path);
        return s.isFile() && s.size === 64
          ? readFileSync(path, "utf8")
          : undefined;
      } catch {
        return undefined;
      }
    },
    // Replaces any earlier approval for the path; one version at a time.
    approve(file: string, digest: string) {
      const path = record(file, true),
        next = `${path}.${randomUUID()}`;
      writeFileSync(next, digest, { flag: "wx", mode: 0o600 });
      renameSync(next, path);
    },
    // Consume before use. Losing a cue is safer than repeating it.
    claim(key: string): "new" | "existing" | "failed" {
      let path;
      try {
        path = join(directory("reminders", true), sha256(key));
        closeSync(openSync(path, "wx", 0o600));
        return "new";
      } catch (error) {
        return path && field(error, "code") === "EEXIST"
          ? "existing"
          : "failed";
      }
    },
  };
}
