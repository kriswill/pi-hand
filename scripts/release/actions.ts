import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { field, present } from "../../src/values.ts";
import {
  gh,
  git,
  remote,
  repo,
  requireThat,
  sha,
  temp,
  text,
  url,
} from "./io.ts";
import { observe, pageFor, variables } from "./observe.ts";
import { inspect, stage, verifyTag } from "./assets.ts";
import { decide } from "./state.ts";
import type { Evidence } from "./state.ts";

export type TagOps = {
  check: () => void;
  sign: () => string;
  reserve: () => void;
  gate: () => string | undefined;
  push: (object: string) => void;
  remote: () => string | undefined;
};
// Reserve with POST, never PATCH. A lost reply may mean a successful write.
// Keep the fence and gate for reconciliation rather than deleting on timeout.
export function pushTag(tag: string, ops: TagOps) {
  ops.check();
  const object = sha(ops.sign());
  const existing = ops.remote();
  if (existing) {
    requireThat(existing === object, "Conflicting tag");
    return "already present";
  }
  requireThat(ops.gate() === undefined, "Release gate already reserved");
  ops.reserve();
  requireThat(ops.gate() === tag, "Gate changed. Do not push.");
  ops.check();
  ops.push(object);
  requireThat(
    ops.remote() === object,
    "Tag push outcome uncertain. Check remote before retrying.",
  );
  return "signed tag confirmed";
}
function tagRelease(e: Evidence) {
  const target = sha(present(e.target));
  const tag = `v${e.version}`;
  const ref = `refs/tags/${tag}`;
  return pushTag(tag, {
    check() {
      requireThat(remote("refs/heads/main") === target, "Main moved");
      git("merge-base", "--is-ancestor", target, "origin/main");
    },
    sign() {
      if (!git("tag", "--list", tag)) {
        git("tag", "-s", tag, target, "-m", `pi-hand ${e.version}`);
      }
      git("verify-tag", ref);
      requireThat(
        git("rev-parse", `${ref}^{commit}`) === target,
        "Local tag conflict",
      );
      return git("rev-parse", ref);
    },
    reserve() {
      gh(
        "api",
        "--method",
        "POST",
        `repos/${repo}/actions/variables`,
        "-f",
        "name=NPM_JS_TAG",
        "-f",
        `value=${tag}`,
      );
    },
    gate() {
      const vars = variables();
      requireThat(vars.enabled, "Publication disabled");
      requireThat(
        !e.version.includes("-") ||
          (vars.latest === tag) === (e.channel === "latest"),
        "Channel changed",
      );
      return vars.gate;
    },
    remote: () => remote(ref),
    push(object) {
      git("push", "--no-follow-tags", `${url}.git`, `${object}:${ref}`);
    },
  });
}
export function pin(e: Evidence, action: string, commit: string) {
  const decision = decide(e);
  requireThat(
    decision.action === action &&
      (decision.state === "READY" || action === "repair"),
    decision.next,
  );
  requireThat(
    sha(commit) === present(e.target),
    "Expected release commit changed",
  );
  requireThat(e.qualified, "Missing original qualification");
}
export function requireChannel(e: Evidence, expected?: string) {
  requireThat(
    (expected ?? (e.version.includes("-") ? undefined : "latest")) ===
      e.channel,
    "Confirm --channel latest or next explicitly for release candidates",
  );
}
export function validateOrTag(
  e: Evidence,
  action: string,
  commit: string,
  dispatched: (id: number) => void,
) {
  pin(e, action, commit);
  const info = temp((dir) => inspect(e, dir));
  const current = observe(e.version);
  pin(current, action, commit);
  requireThat(
    current.qualified === e.qualified &&
      current.channel === e.channel &&
      current.validation?.id === e.validation?.id,
    "Eligibility changed",
  );
  if (action === "validate") {
    const run = gh("workflow", "run", "release.yml", "--ref", "main");
    requireThat(
      /^https:\/\/github\.com\/kriswill\/pi-hand\/actions\/runs\/\d+$/u.test(
        run,
      ),
      "Check workflow dispatch outcome before retrying.",
    );
    const id = Number(run.split("/").at(-1));
    dispatched(id);
    requireThat(
      observe(e.version).validation?.id === id,
      `Dispatched ${id} not yet confirmed; reconcile before retrying.`,
    );
    return { info, run };
  }
  requireThat(action === "tag", "Unexpected action");
  return { info, result: tagRelease(current) };
}
export function checkDraft(page: unknown, e: Evidence, body: string) {
  requireThat(
    field(page, "draft") === true &&
      field(page, "tag_name") === `v${e.version}` &&
      field(page, "name") === e.version,
    "Unexpected draft, title or tag",
  );
  requireThat(
    text(page, "body").replaceAll("\r\n", "\n").trim() ===
      body.replaceAll("\r\n", "\n"),
    "Draft differs from reviewed notes",
  );
  requireThat(
    field(page, "prerelease") === e.version.includes("-"),
    "Unexpected prerelease status",
  );
}
function createDraft(e: Evidence, dir: string, body: string) {
  const file = join(dir, "notes.md");
  writeFileSync(file, body, { flag: "wx" });
  gh(
    "release",
    "create",
    `v${e.version}`,
    "--verify-tag",
    "--draft",
    "--title",
    e.version,
    "--notes-file",
    file,
    ...(e.version.includes("-") ? ["--prerelease"] : []),
  );
}
// A successful create can precede visibility in the releases list. Only
// retry absence: an API error or conflicting draft must stop immediately.
export function visibleDraft<T>(
  read: () => T | undefined,
  wait: (ms: number) => void,
) {
  for (const delay of [0, 1000, 2000, 4000, 8000]) {
    if (delay) {
      wait(delay);
    }
    const page = read();
    if (page !== undefined) {
      return page;
    }
  }
  throw Error(
    "Created draft not visible yet. Reconcile before any further writes.",
  );
}
function verifyPage(e: Evidence, body: string) {
  const page = e.page
    ? pageFor(e.version)
    : visibleDraft(
        () => pageFor(e.version),
        (ms) => Bun.sleepSync(ms),
      );
  if (e.page === "public") {
    requireThat(field(page, "draft") === false, "Visibility changed");
  } else {
    checkDraft(page, e, body);
  }
}
/** The reviewed text of a release page. Read before the fence, so a refusal leaves none. */
export function pageText(version: string, file: string) {
  const body = readFileSync(file, "utf8").trim();
  for (const part of [`/v${version}/`, "pi-hand --self-test"]) {
    requireThat(body.includes(part), `Release notes lack ${part}`);
  }
  // Each command by itself: one line can have two.
  for (const command of body.split(/&&|[;|`\n]/u)) {
    const installs =
      /\b(?:npm|bun)\b.*\b(?:i|install|add)\b/u.test(command) &&
      command.includes("@kriswill/pi-hand");
    requireThat(
      !installs || /\s--ignore-scripts(?:\s|$)/u.test(command),
      `Release notes lack --ignore-scripts in: ${command.trim()}`,
    );
  }
  return body;
}
export function releasePage(
  e: Evidence,
  action: string,
  commit: string,
  body: string,
) {
  pin(e, action, commit);
  return temp((dir) => {
    const result = stage(e, dir);
    const current = observe(e.version);
    pin(current, action, commit);
    requireThat(
      current.tagObject === e.tagObject &&
        current.qualified === e.qualified &&
        JSON.stringify(current.assets) === JSON.stringify(e.assets),
      "Release evidence changed",
    );
    requireThat(
      action === "draft" || action === "repair" || action === "publish-page",
      "Unexpected page operation",
    );
    if (!current.page) {
      createDraft(current, dir, body);
    }
    verifyPage(current, body);
    const tag = `v${e.version}`;
    if (action === "publish-page") {
      requireThat(result.missing.length === 0, "Incomplete draft");
      gh(
        "release",
        "edit",
        tag,
        "--draft=false",
        e.version.includes("-") ? "--latest=false" : "--latest",
      );
    } else {
      for (const file of result.missing) {
        gh("release", "upload", tag, join(dir, file));
      }
    }
    return confirmPage(e, action, result.hashes);
  });
}
function confirmPage(
  e: Evidence,
  action: string,
  hashes: Record<string, string>,
) {
  const after = observe(e.version);
  requireThat(
    after.tagObject === e.tagObject &&
      after.missing?.length === 0 &&
      Object.entries(hashes).every(
        ([file, hash]) => after.assets?.[file] === hash,
      ),
    "Inspect partial release; do not overwrite",
  );
  if (action === "publish-page") {
    requireThat(
      after.page === "public" && after.latest !== false,
      "Check public release and latest",
    );
  }
  return { page: after.page, hashes };
}
export function cleanup(e: Evidence, commit: string) {
  pin(e, "cleanup", commit);
  verifyTag(e);
  const audit = temp((dir) => stage(e, dir));
  requireThat(!audit.missing.length, "Missing release assets");
  const current = observe(e.version);
  pin(current, "cleanup", commit);
  requireThat(
    current.tagObject === e.tagObject &&
      current.gate === `v${e.version}` &&
      Object.entries(audit.hashes).every(
        ([file, hash]) => current.assets?.[file] === hash,
      ),
    "Release changed; leave configuration alone.",
  );
  gh("variable", "delete", "NPM_JS_TAG");
  requireThat(variables().gate === undefined, "Reconcile gate state");
  return "NPM_JS_TAG cleared";
}
