import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { isRecord, objectJSON, present } from "../src/values.ts";
import type { JsonObject } from "../src/values.ts";
import { digest } from "../scripts/release/io.ts";

export const sha = "a".repeat(40),
  tag = "b".repeat(40),
  base = "c".repeat(40);
export const version = "1.2.3",
  repo = "kriswill/pi-hand",
  url = `https://github.com/${repo}`;
export const meta = { name: "@kriswill/pi-hand", version, private: true };
const ref = `refs/tags/v${version}`,
  branch = `refs/heads/release/${version}`;
const repository = { full_name: repo };
const common = {
  head_sha: sha,
  status: "completed",
  conclusion: "success",
  repository,
  head_repository: repository,
};
const predicateType = "https://slsa.dev/provenance/v1";
const encode = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64");
export function state(home: string) {
  const data = objectJSON(readFileSync(join(home, "state"), "utf8"));
  const { writes, assets } = data;
  assert(
    Array.isArray(writes) &&
      writes.every((v) => typeof v === "string") &&
      isRecord(assets) &&
      !Array.isArray(assets),
  );
  return { ...data, writes, assets };
}
class Fixture {
  readonly data: JsonObject;
  readonly args = process.argv.slice(3);
  readonly last = present(this.args.at(-1));
  readonly interrupt = process.env.INTERRUPT;
  constructor(readonly home: string) {
    this.data = state(home);
  }
  file(name: string) {
    return join(this.home, name);
  }
  effect(label: string) {
    const { writes } = this.data;
    assert(Array.isArray(writes));
    writes.push(label);
    writeFileSync(this.file("state"), JSON.stringify(this.data));
    if (this.interrupt === label) {
      process.exit(81);
    }
  }
  git() {
    const { data: s, last: p, args } = this;
    switch (args[0]) {
      case "ls-remote": {
        const refs: JsonObject = {
          "refs/heads/main": s.merged ? sha : base,
          [branch]: s.branch,
          [ref]: s.remote,
          [ref + "^{}"]: s.remote ? sha : undefined,
        };
        if (refs[p]) {
          console.log(`${refs[p]}\t${p}`);
        }
        return;
      }
      case "tag":
        return this.sign();
      case "rev-parse":
        console.log(
          p === "HEAD^" ? base : [ref, "HEAD"].includes(p) ? tag : sha,
        );
        return;
      case "branch":
        console.log(`release/${version}`);
        return;
      case "diff":
        console.log(
          "docs/CHANGELOG.md\ndocs/EXTENSION.md\ndocs/RELEASE.md\ndocs/SPEC.md\npackage.json",
        );
        return;
      case "show":
        console.log("notice");
        return;
      default:
        return this.gitWrite();
    }
  }
  sign() {
    const { data: s, args } = this;
    if (args[1] === "--list") {
      console.log(s.local ?? "");
      return;
    }
    assert(args[1] === "-s" && args.includes(sha) && !s.local);
    s.local = "v" + version;
    return this.effect("sign");
  }
  gitWrite() {
    const { data: s, last: p, args } = this;
    if (
      ["verify-tag", "verify-commit", "merge-base", "status"].includes(
        present(args[0]),
      )
    ) {
      return;
    }
    if (args[0] === "push") {
      if (p === `${tag}:${branch}`) {
        assert(!s.branch);
        s.branch = tag;
        return this.effect("branch");
      }
      assert(p === `${tag}:${ref}` && !s.remote && s.gate === `v${version}`);
      s.remote = tag;
      return this.effect("push");
    }
    assert.equal(args[0], "worktree");
    if (args[1] === "remove") {
      return;
    }
    assert.equal(args[1], "add");
    const dir = join(present(args.at(-2)), "scripts");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "package.sh"),
      "mkdir dist; cd dist; echo source >pi-hand-1.2.3.tgz; sha256sum pi-hand-1.2.3.tgz >pi-hand-1.2.3.tgz.sha256",
    );
  }
  curl() {
    const p = this.last,
      file = this.file("pi-hand.tgz"),
      dest = present(this.args.at(-2));
    if (p.endsWith(".tgz")) {
      copyFileSync(file, dest);
      return;
    }
    const integrity = digest(file, "sha512");
    const dist = {
      integrity,
      tarball: `https://registry.npmjs.org/@kriswill/pi-hand/-/pi-hand-${version}.tgz`,
      attestations: {
        url: `https://registry.npmjs.org/-/npm/v1/attestations/@kriswill%2fpi-hand@${version}`,
        provenance: { predicateType },
      },
    };
    const published = this.data.published;
    const metadata = {
      name: meta.name,
      "dist-tags": { latest: published ? version : "1.2.2" },
      versions: published ? { [version]: { dist } } : {},
    };
    const data = JSON.stringify(
      p.includes("attestations") ? attestations(integrity) : metadata,
    );
    if (this.args.includes("-o")) {
      writeFileSync(dest, data);
    } else {
      console.log(data);
    }
  }
  gh() {
    const { data: s, last: p, args } = this;
    switch (args.slice(0, 2).join(" ")) {
      case "pr create":
        assert(s.branch === tag && !s.pr);
        s.pr = true;
        this.effect("pr");
        console.log(url + "/pull/57");
        return;
      case "workflow run":
        s.validated = true;
        this.effect("dispatch");
        console.log(url + "/actions/runs/72");
        return;
      case "api --method":
        assert(args[2] === "POST" && !s.gate && p === `value=v${version}`);
        s.gate = "v" + version;
        return this.effect("reserve");
      case "variable delete":
        assert.equal(s.gate, "v" + version);
        delete s.gate;
        return this.effect("cleanup");
      default:
        return this.release();
    }
  }
  release() {
    const { data: s, args } = this;
    switch (args.slice(0, 2).join(" ")) {
      case "release create":
        assert(
          args.includes("--draft") && args.includes("--verify-tag") && !s.draft,
        );
        s.draft = true;
        return this.effect("draft");
      case "release upload":
        return this.upload();
      case "release edit":
        assert(
          s.draft &&
            Object.keys(state(this.home).assets).length === 6 &&
            args.includes("--draft=false"),
        );
        s.draft = false;
        return this.effect("page");
      default:
        assert.equal(args[0], "api");
        this.api();
    }
  }
  upload() {
    const { assets } = this.data;
    assert(assets && typeof assets === "object" && !Array.isArray(assets));
    const name = basename(this.last);
    assert(!Object.hasOwn(assets, name) && !this.args.includes("--clobber"));
    assets[name] = "sha256:" + digest(this.last);
    this.effect(`asset${Object.keys(assets).length}`);
  }
  api() {
    if (this.interrupt === "outage") {
      process.exit(87);
    }
    if (this.last.endsWith("/zip")) {
      writeFileSync(
        1,
        readFileSync(
          this.file(this.last.includes("/1/") ? "npm.zip" : "windows.zip"),
        ),
      );
      return;
    }
    const data = this.read();
    console.log(JSON.stringify(this.args.includes("--slurp") ? [data] : data));
  }
  read() {
    const { data: s, last: p } = this;
    if (p.includes("/contents/package.json")) {
      return {
        content: encode(s.merged ? meta : { ...meta, version: "1.2.2" }),
      };
    }
    if (p.includes("/actions/variables")) {
      const variables = [{ name: "NPM_PUBLISH_ENABLED", value: "true" }];
      if (typeof s.gate === "string") {
        variables.push({ name: "NPM_JS_TAG", value: s.gate });
      }
      return { variables };
    }
    if (p.includes("/pulls?")) {
      return s.pr
        ? [
            {
              number: 57,
              head: { repo: repository, sha: tag },
              state: s.merged ? "closed" : "open",
              merged_at: s.merged ? "today" : null,
              merge_commit_sha: sha,
            },
          ]
        : [];
    }
    if (p.includes("/releases/latest")) {
      return { tag_name: "v" + version };
    }
    if (p.includes("/releases?")) {
      return s.draft === undefined
        ? []
        : [
            {
              tag_name: "v" + version,
              name: version,
              draft: s.draft,
              prerelease: false,
              body: readFileSync(this.file("notes"), "utf8"),
              assets: Object.entries(state(this.home).assets).map(
                ([name, hash]) => ({ name, digest: hash }),
              ),
            },
          ];
    }
    return this.actions();
  }
  actions() {
    const { last: p, data: s } = this;
    if (p.includes("/workflows/ci.yml/")) {
      return {
        workflow_runs: [
          { ...common, id: 71, head_branch: "main", event: "push" },
        ],
      };
    }
    if (p.includes("/workflows/release.yml/")) {
      const manual = p.includes("event=workflow_dispatch"),
        ok = manual ? s.validated && this.interrupt !== "delayed" : s.remote;
      return {
        workflow_runs: ok
          ? [
              {
                ...common,
                id: manual ? 72 : 73,
                head_branch: manual ? "main" : "v" + version,
                event: manual ? "workflow_dispatch" : "push",
              },
            ]
          : [],
      };
    }
    if (p.includes("/jobs")) {
      return jobs(p, !!s.published);
    }
    assert(p.includes("/artifacts?"));
    return {
      artifacts: ["npm", "windows"].map((k, i) => ({
        id: i + 1,
        expired: false,
        name: `pi-hand-${k}`,
        digest: `sha256:${digest(this.file(k + ".zip"))}`,
      })),
    };
  }
}
function jobs(path: string, published: boolean) {
  const names = path.includes("/71/")
    ? ["qualified"]
    : path.includes("/72/")
      ? ["validate"]
      : ["validate", `Publish v${version} to npm (latest)`, "verify"];
  const rows = names.map((name, i) => ({ ...common, id: i + 1, name }));
  if (rows.length === 3 && !published) {
    present(rows[1]).status = "waiting";
    rows.pop();
  }
  return { jobs: rows };
}
function attestations(integrity: string) {
  const subject = [
    {
      name: `pkg:npm/%40kriswill/pi-hand@${version}`,
      digest: {
        sha512: Buffer.from(integrity.slice(7), "base64").toString("hex"),
      },
    },
  ];
  const buildDefinition = {
    externalParameters: {
      workflow: { ref, repository: url, path: ".github/workflows/release.yml" },
    },
    resolvedDependencies: [
      { uri: `git+${url}@${ref}`, digest: { gitCommit: sha } },
    ],
  };
  const payload = encode({ subject, predicate: { buildDefinition } });
  return {
    attestations: [{ predicateType, bundle: { dsseEnvelope: { payload } } }],
  };
}
if (import.meta.main) {
  const tool = process.argv[2];
  assert(tool === "gh" || tool === "git" || tool === "curl");
  new Fixture(present(process.env.FIXTURE))[tool]();
}
