// npm integrity values for the unmodified Bun 1.5.0 compiler inputs. Never
// resolve a mutable tag or reuse a distro-patched executable in a release.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";

const integrity = {
  "linux-x64-baseline":
    "IqKaO8sYyULHJnqfkC7fd8UxtUD92W08UjbQXDmode8b1vu3KOL0FKo3NitCi74Nua1+RESMdBBIyc1fPATCvA==",
  "linux-aarch64":
    "2wuCl4uzDRyEcce91YcO/znzgCJPHNQ4tWp8tA24hreFW0jVlOwochNZ4ikPQ7rLFuh13ZpnWj766m3JcrVYhQ==",
  "darwin-aarch64":
    "4TxAYZCfVYcbjWLSCJQHnSHy6MO+XcVeyntguKYiUZfuYsQAVb3M0urLb4e6GkUosL6r3hfbZUwvjKTiG3uNNQ==",
  "windows-x64-baseline":
    "2/oaXi9osI03HetQeB3n2WyXFaU5W3sPCeMzyWZzb+mibraq69EQA2Nl/eWacA4H0dLD0VcTkaVP0ZwmSp3/mA==",
  "windows-aarch64":
    "ggpDqzEelHMQ3oEQXE+oRcOozstKZdDe9UJVZMsvCzZSIVQXSHAfv36xOZfIk9tj2y2nm0wBaiJfCQxgInEQeg==",
};
export async function runtime(stage, compiler) {
  const id = compiler.slice(4).replace("arm64", "aarch64");
  assert.equal(Bun.version, "1.5.0");
  assert(Object.hasOwn(integrity, id));
  const url = `https://registry.npmjs.org/@oven/bun-${id}/-/bun-${id}-${Bun.version}.tgz`;
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  assert(res.ok, `${url}: ${res.status}`);
  const body = await res.arrayBuffer();
  assert.equal(
    createHash("sha512").update(Buffer.from(body)).digest("base64"),
    integrity[id],
    url,
  );
  const file = id.startsWith("windows-")
    ? "package/bin/bun.exe"
    : "package/bin/bun";
  writeFileSync(join(stage, "runtime.tgz"), new Uint8Array(body));
  rmSync(join(stage, "package"), { recursive: true, force: true });
  execFileSync("tar", ["-xzf", "runtime.tgz", file], { cwd: stage });
  return join(stage, file);
}
