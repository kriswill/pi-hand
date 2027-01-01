import manifest from "../package.json" with { type: "json" };
import { expect, test } from "bun:test";
import { loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { options } from "../scripts/release/cli.ts";
import { decide, names, guidance } from "../scripts/release/state.ts";
import type { Evidence } from "../scripts/release/state.ts";
import {
  requireChannel,
  checkDraft,
  pageText,
  pin,
  pushTag,
  visibleDraft,
} from "../scripts/release/actions.ts";
import type { TagOps } from "../scripts/release/actions.ts";
import {
  checkManifest,
  compareAssets,
  provenance,
} from "../scripts/release/assets.ts";
import { changes, notes } from "../scripts/release/prepare.ts";
import { guarded, save } from "../scripts/release/journal.ts";
import { report } from "../scripts/release/report.ts";
import { clean, temp, url, versionOf } from "../scripts/release/io.ts";
const commit = "a".repeat(40),
  other = "b".repeat(40);
const base: Evidence = {
  version: "1.2.3",
  main: commit,
  current: "1.2.2",
  channel: "latest",
  enabled: true,
};
const merged = {
  ...base,
  target: commit,
  pr: 3,
  prState: "merged",
  current: base.version,
};
const qualified = { ...merged, qualified: 71 };
const validated = { ...qualified, validation: { id: 72, state: "success" } };
const tagged = {
  ...validated,
  tag: commit,
  tagObject: other,
  signed: true,
  gate: "v1.2.3",
  deployment: { id: 73, state: "in_progress" },
};
const published = {
  ...tagged,
  publish: "success",
  verify: "success",
  integrity: "sha512-fixture",
  channelVersion: "1.2.3",
};
const state = (e: Evidence) => decide(e).action;
test("observable steps are separate; approved deployment is not verification", () => {
  expect(state(base)).toBe("prepare");
  expect(state({ ...base, prState: "open", pr: 3 })).toBe("review");
  expect(state(merged)).toBe("qualify");
  expect(state({ ...merged, ci: { id: 71, state: "queued" } })).toBe("watch");
  expect(state(qualified)).toBe("validate");
  expect(state(validated)).toBe("tag");
  expect(state({ ...tagged, publish: "waiting" })).toBe("approval");
  expect(state({ ...tagged, publish: "success" })).toBe("verify");
  expect(state(published)).toBe("draft");
  expect(state({ ...published, page: "draft", missing: [] })).toBe(
    "publish-page",
  );
  expect(state({ ...published, page: "public", missing: ["foo"] })).toBe(
    "repair",
  );
  expect(state({ ...published, page: "public", missing: [] })).toBe("cleanup");
  expect(
    state({ ...published, page: "public", missing: [], gate: undefined }),
  ).toBe("audit");
});
test("main, tag, version, review, publishing and gate conflicts fail closed", () => {
  for (const e of [
    { ...validated, enabled: false },
    { ...validated, main: other },
    { ...validated, channelVersion: "2.0.0" },
    { ...validated, gate: "v0.1.0" },
    { ...validated, gate: "v1.2.3" },
    { ...validated, pending: true },
    { ...validated, integrity: "published" },
    { ...validated, qualified: undefined },
    { ...validated, tag: other },
    { ...validated, validation: { id: 1, state: "skipped" } },
  ]) {
    expect(() => pin(e, "tag", commit)).toThrow();
  }
  expect(() => pin(validated, "tag", other)).toThrow();
  expect(() => pin(published, "cleanup", commit)).toThrow();
  expect(guidance({ ...validated, gate: "other" })).toContain("Do not replace");
  expect(
    decide({ ...tagged, deployment: { id: 3, state: "failure" } }).state,
  ).toBe("UNKNOWN");
  expect(decide({ ...published, publish: "waiting" }).state).toBe("CONFLICT");
  expect(decide({ ...published, verify: "failure" }).next).toContain(
    "Never republish",
  );
});
test("a response lost after signing, reserving or pushing cannot cause a second push", () => {
  for (const interrupt of ["sign", "reserve", "push", "never"]) {
    let gate: string | undefined,
      remote: string | undefined,
      point = interrupt,
      signs = 0,
      pushes = 0;
    const fail = (at: string) => {
      if (at === point) {
        point = "";
        throw Error("lost reply");
      }
    };
    const ops: TagOps = {
      check() {},
      sign() {
        signs = 1;
        fail("sign");
        return other;
      },
      gate: () => gate,
      reserve() {
        gate = "v1.2.3";
        fail("reserve");
      },
      push(object) {
        pushes++;
        remote = object;
        fail("push");
      },
      remote: () => remote,
    };
    if (interrupt !== "never") {
      expect(() => pushTag("v1.2.3", ops)).toThrow("lost reply");
    }
    if (interrupt === "reserve") {
      expect(() => pushTag("v1.2.3", ops)).toThrow("already reserved");
      expect(remote).toBeUndefined();
      expect(pushes).toBe(0);
      // Synthetic operator verified absence and released this reservation.
      gate = undefined;
    }
    pushTag("v1.2.3", ops);
    pushTag("v1.2.3", ops);
    expect([remote, signs, pushes]).toEqual([other, 1, 1]);
    expect(() => pushTag("v1.2.3", { ...ops, remote: () => commit })).toThrow(
      "Conflicting",
    );
  }
});
test("fence excludes concurrent writes and persists after an ambiguous outcome", () => {
  temp((dir) => {
    const lock = join(dir, "pending.json");
    guarded(dir, base, "pr", () => {
      expect(() => guarded(dir, base, "pr", () => true)).toThrow("Unresolved");
    });
    expect(existsSync(lock)).toBe(false);
    expect(() =>
      guarded(dir, base, "validate", () => {
        throw Error("network");
      }),
    ).toThrow("network");
    expect(() => guarded(dir, base, "tag", () => true)).toThrow("Unresolved");
    expect(statSync(lock).mode & 0o077).toBe(0);
    save(dir, "release.json", '{"published":true}');
    expect(state(base)).toBe("prepare");
    expect(readFileSync(join(dir, "events.jsonl"), "utf8")).not.toContain(
      "returned:validate",
    );
  });
});
test("only missing assets can be added after interruption at any of six uploads", () => {
  const expected = Object.fromEntries(
    names(base.version).map((file, i) => [file, `sha256:${i}`]),
  );
  expect(Object.keys(expected)).toHaveLength(6);
  for (let i = 0; i <= 6; i++) {
    const done = Object.fromEntries(Object.entries(expected).slice(0, i));
    expect(compareAssets(done, expected)).toEqual(names(base.version).slice(i));
  }
  expect(() =>
    compareAssets({ "pi-hand-windows.zip": "other" }, expected),
  ).toThrow("overwrite");
  expect(() => compareAssets({ extra: "other" }, expected)).toThrow();
  const page = {
    name: base.version,
    tag_name: "v1.2.3",
    body: "notes",
    draft: true,
    prerelease: false,
  };
  checkDraft(page, base, "notes");
  expect(() => checkDraft(page, base, "changed")).toThrow();
  expect(() => checkDraft({ ...page, draft: false }, base, "notes")).toThrow();
});
test("validate CLI version and mutation boundary before contacting providers", () => {
  for (const version of ["1.2.3-rc.1", "0.0.0", "1.2.3"]) {
    expect(versionOf(version)).toBe(version);
  }
  for (const version of [
    "1.2.3-native",
    "1.02.3",
    "../../",
    "1.2.3\n",
    "v1.2.3",
  ]) {
    expect(() => versionOf(version)).toThrow();
  }
  for (const args of [
    ["status", "--apply"],
    ["tag", "--apply"],
    ["tag", "1.2.3", "--apply", "--dry-run"],
    ["recover", "1.2.3", "--apply"],
    ["pr", "1.2.3", "--watch"],
    ["status", "--timeout", "0"],
    ["tag", "--force"],
  ]) {
    expect(() => options(args)).toThrow();
  }
  expect(options(["tag", "1.2.3"]).apply).toBeUndefined();
});
const fixture = (path: string) => {
  if (path === "package.json") {
    return `{ "name": "@kriswill/pi-hand", "version": "1.2.2", "private":true,"pi":{"image":"https://raw.githubusercontent.com/kriswill/pi-hand/v1.2.2/media/demo.gif"},"dependencies":{"x":"1.2.2"}}`;
  }
  return path === "docs/CHANGELOG.md"
    ? "# pi-hand changelog\n\n## 1.2.2\n\n- Old info"
    : "1.2.2";
};
test("release edits pin the catalog image without bumping unrelated dependency versions", () => {
  const edits = changes(fixture, "1.2.3", "- Fresh info");
  expect(edits.size).toBe(5);
  expect(edits.get("package.json")).toContain('"x":"1.2.2"');
  const body = notes("1.2.3", "1.2.2", edits.get("docs/CHANGELOG.md") ?? "");
  expect(body).toContain("Fresh info");
  expect(body).not.toContain("Old info");
  expect(body).toContain("compare/v1.2.2...v1.2.3");
  expect(body).toContain("\npi-hand --update\npi-hand --self-test\n");
  expect(body).not.toMatch(/npm install|bun add/u);
  const entry = "\n## 1.2.3-rc.1\n\n- Try it";
  expect(notes("1.2.3-rc.1", "1.2.2", entry, "next")).toContain(
    "\nPI_HAND_UPDATE_CHANNEL=next pi-hand --update\n",
  );
  expect(notes("1.2.3-rc.1", "1.2.2", entry, "latest")).not.toContain(
    "CHANNEL",
  );
  expect(() => changes(fixture, "1.2.1", "- bad")).toThrow();
});
test("a release page names its version and the self-test, and installs without scripts", () => {
  const good = notes("1.2.3", "1.2.2", "\n## 1.2.3\n\n- Fresh info");
  const bun = "bun add -g --ignore-scripts @kriswill/pi-hand";
  const extra = `${good}\nAfter \`npm install\`: \`${bun}\``;
  temp((dir) => {
    const file = join(dir, "notes.md");
    const read = (body: string) => () => {
      writeFileSync(file, body);
      return pageText("1.2.3", file);
    };
    expect(read(good)()).toBe(good.trim());
    expect(read(extra)()).toBe(extra);
    expect(read(good.replaceAll("v1.2.3", "v1.2.2"))).toThrow("/v1.2.3/");
    expect(read(good.replace("--self-test", ""))).toThrow("--self-test");
    const npm = "npm.cmd install -g @kriswill/pi-hand@1.2.3";
    expect(read(`${good}\n${npm} --ignore-scripts`)()).toContain(npm);
    for (const bad of [
      bun.replace(" --ignore-scripts", ""),
      npm,
      `${npm} --ignore-scripts=false`,
      `${npm} --ignore-scripts && bun add -g @kriswill/pi-hand`,
    ]) {
      expect(read(`${good}\n${bad}`)).toThrow("lack --ignore-scripts in");
    }
  });
});
test("package and provenance must identify the workflow, commit, version and bytes", () => {
  const pkg = {
    name: "@kriswill/pi-hand",
    version: base.version,
    license: "MIT",
    repository: { url: `git+${url}.git` },
    pi: {
      image:
        "https://raw.githubusercontent.com/kriswill/pi-hand/v1.2.3/media/demo.gif",
    },
    dependencies: manifest.dependencies,
  };
  checkManifest(pkg, base.version);
  for (const dependencies of [
    undefined,
    {},
    { "smol-toml": "^1.9.1" },
    { "smol-toml": "1.9.2" },
    { "smol-toml": "1.9.1", other: "1.0.0" },
    { other: "1.9.1" },
  ]) {
    expect(() => checkManifest({ ...pkg, dependencies }, base.version)).toThrow(
      "Unexpected npm dependencies",
    );
  }
  expect(() => checkManifest({ ...pkg, scripts: {} }, base.version)).toThrow();
  const workflow = {
    repository: url,
    path: ".github/workflows/release.yml",
    ref: "refs/tags/v1.2.3",
  };
  const dependency = {
    uri: `git+${url}@${workflow.ref}`,
    digest: { gitCommit: commit },
  };
  const proof = {
    subject: [
      {
        name: "pkg:npm/%40kriswill/pi-hand@1.2.3",
        digest: { sha512: "ab".repeat(64) },
      },
    ],
    predicate: {
      buildDefinition: {
        externalParameters: { workflow },
        resolvedDependencies: [dependency],
      },
    },
  };
  const sri =
    "sha512-" + Buffer.from("ab".repeat(64), "hex").toString("base64");
  provenance(proof, merged, sri);
  expect(() => provenance(proof, merged, "sha512-ZA==")).toThrow();
  expect(() => provenance(proof, { ...merged, target: other }, sri)).toThrow();
  workflow.ref = "refs/heads/main";
  expect(() => provenance(proof, merged, sri)).toThrow();
});
test("reports sanitize terminal controls and HTML, suppress CLI hints and identify the approval target", () => {
  const e = { ...tagged, publish: "waiting", active: ["<script>bad</script>"] };
  expect(clean("\u001b[31mhello\u001b[0m\n")).toBe("hello");
  expect(report(e, "text")).toContain(`${url}/actions/runs/73`);
  expect(report(e, "summary")).toContain("&lt;script&gt;");
  const page = report(e, "html");
  expect(page).toContain("theme-toggle");
  expect(page).not.toContain("<script>bad");
  expect(page).not.toContain("@import");
});
if (existsSync(".git")) {
  test("Pi discovers all eight trusted project skills without diagnostics", () => {
    const result = loadSkillsFromDir({
      dir: join(process.cwd(), ".agents/skills"),
      source: "project",
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.skills.map((s) => s.name).sort()).toEqual([
      "ci-investigate",
      "pr-integrate",
      "release",
      "release-notes",
      "release-prepare",
      "release-publish",
      "release-qualify",
      "release-recover",
    ]);
  });
}

test("only absent draft reads retry, with bounded waits and no writes", () => {
  const waits: Array<number> = [];
  const wait = (ms: number) => {
    waits.push(ms);
  };
  const page = {
    draft: true,
    name: "1.2.3",
    tag_name: "v1.2.3",
    prerelease: false,
    body: "notes",
  };
  let calls = 0;
  const result = visibleDraft(() => (++calls < 3 ? undefined : page), wait);
  checkDraft(result, base, "notes");
  expect(waits).toEqual([1000, 2000]);
  expect(() =>
    visibleDraft(() => {
      throw Error("API unavailable");
    }, wait),
  ).toThrow("API unavailable");
  expect(() =>
    checkDraft(
      visibleDraft(() => ({ ...page, draft: false }), wait),
      base,
      "notes",
    ),
  ).toThrow();
  expect(waits).toHaveLength(2);
  waits.length = 0;
  expect(() => visibleDraft(() => undefined, wait)).toThrow("Reconcile");
  expect(waits).toEqual([1000, 2000, 4000, 8000]);
});

test("approval requires current controls and a verified tag; terminal jobs never wait", () => {
  const waiting = { ...tagged, publish: "waiting" };
  for (const changes of [
    { enabled: false },
    { gate: "other" },
    { gate: undefined },
    { signed: false },
    { signed: undefined },
  ]) {
    expect(decide({ ...waiting, ...changes }).state).toBe("BLOCKED");
  }
  for (const verify of ["cancelled", "skipped", "timed_out", "failure"]) {
    const next = decide({ ...published, publish: "failure", verify });
    expect(next.state).toBe("FAILED");
    expect(next.action).toBe("verify");
  }
  expect(
    decide({ ...tagged, publish: "success", verify: "cancelled" }).state,
  ).toBe("FAILED");
});

test("RC target channel is explicit and missing inputs cannot create a fence", () => {
  const rc = { ...validated, version: "1.2.3-rc.1", channel: "next" };
  expect(() => requireChannel(rc)).toThrow();
  requireChannel(rc, "next");
  expect(() => requireChannel({ ...rc, channel: "latest" }, "next")).toThrow();
  for (const command of ["pr", "draft", "repair", "publish-page"]) {
    expect(() =>
      options([command, "1.2.3", "--apply", "--expect", commit]),
    ).toThrow("--file");
  }
  expect(() => options(["assets", "1.2.3", "--html"])).toThrow();
});
