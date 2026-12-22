export type Job = { id: number; state: string };
export type Evidence = {
  version: string;
  pending?: boolean;
  active?: Array<string>;
  channel: string;
  main: string;
  current: string;
  target?: string;
  pr?: number;
  prState?: string;
  prHead?: string;
  qualified?: number;
  ci?: Job;
  validation?: Job;
  deployment?: Job;
  publish?: string;
  verify?: string;
  tag?: string;
  tagObject?: string;
  signed?: boolean;
  integrity?: string;
  channelVersion?: string;
  gate?: string;
  enabled: boolean;
  page?: "draft" | "public";
  assets?: Record<string, string>;
  latest?: boolean;
  missing?: Array<string>;
};
export type Phase =
  | "READY"
  | "WAITING"
  | "FAILED"
  | "BLOCKED"
  | "UNKNOWN"
  | "CONFLICT"
  | "COMPLETE";
function step(state: Phase, action: string, next: string) {
  return { state, action, next };
}
function pending(job: Job, stage: string) {
  if (
    [
      "failure",
      "cancelled",
      "timed_out",
      "action_required",
      "skipped",
      "stale",
    ].includes(job.state)
  ) {
    return step(
      "FAILED",
      "diagnose",
      `Inspect ${stage} run ${job.id}; retry only eligible failed jobs.`,
    );
  }
  if (job.state === "success") {
    return step(
      "BLOCKED",
      "inspect",
      `Run ${job.id} lacks a required successful job.`,
    );
  }
  return step("WAITING", "watch", `${stage} · ${job.state} · run ${job.id}`);
}
function published(e: Evidence) {
  if (e.channelVersion !== e.version) {
    return step(
      "BLOCKED",
      "inspect",
      "Channel has moved. Do not retag npm automatically.",
    );
  }
  if (e.page === "public" && e.latest === false) {
    return step(
      "CONFLICT",
      "inspect",
      "Public release is not the expected latest release.",
    );
  }
  return pageStep(e);
}
function pageStep(e: Evidence) {
  if (e.page === "public" && e.missing?.length === 0) {
    return e.gate === `v${e.version}`
      ? step(
          "READY",
          "cleanup",
          "Clear only this release’s gate after verification.",
        )
      : step(
          "READY",
          "audit",
          "Remote milestones present. Audit the six asset digests.",
        );
  }
  if (e.page === "public") {
    return step(
      "BLOCKED",
      "repair",
      "Public assets missing. Review missing files; never overwrite.",
    );
  }
  if (e.page && e.missing?.length === 0) {
    return step(
      "READY",
      "publish-page",
      "Check draft assets and notes before publication.",
    );
  }
  return step(
    "READY",
    "draft",
    e.page
      ? "Review and add only missing assets."
      : "Verify npm and stage the six GitHub assets.",
  );
}
function publishing(e: Evidence) {
  if (!e.deployment) {
    return step(
      "UNKNOWN",
      "observe",
      "Tag exists; locate its release workflow. Never move the tag.",
    );
  }
  if (e.publish === "waiting") {
    return approval(e);
  }
  if (e.publish === "success" || e.integrity) {
    return verification(e, e.deployment);
  }
  if (["failure", "cancelled"].includes(e.deployment.state)) {
    return step(
      "UNKNOWN",
      "diagnose",
      "Inspect every upload attempt. Even a registry 404 does not authorize republishing.",
    );
  }
  return pending(e.deployment, "Deployment");
}
function beforeTag(e: Evidence) {
  if (e.main !== e.target) {
    return step(
      "CONFLICT",
      "inspect",
      "Main advanced; review the release target again.",
    );
  }
  if (e.channelVersion && Bun.semver.order(e.version, e.channelVersion) <= 0) {
    return step(
      "CONFLICT",
      "inspect",
      "Channel is at or ahead of this version. Never move it backwards.",
    );
  }
  if (!e.qualified) {
    return e.ci
      ? pending(e.ci, "Qualification")
      : step(
          "BLOCKED",
          "qualify",
          "No passing qualified job. Inspect main CI.",
        );
  }
  if (!e.validation) {
    return step(
      "READY",
      "validate",
      "Dispatch nonpublishing validation on main.",
    );
  }
  if (e.validation.state !== "success") {
    return pending(e.validation, "Validation");
  }
  if (!e.enabled) {
    return step("BLOCKED", "inspect", "Protected npm publishing is disabled.");
  }
  if (e.gate !== undefined) {
    return step(
      "BLOCKED",
      "inspect",
      "Publication gate already set. Reconcile before touching it.",
    );
  }
  return step(
    "READY",
    "tag",
    "Inspect the qualified package and confirm the signed tag operation.",
  );
}
export function decide(e: Evidence) {
  if (e.pending) {
    return step(
      "UNKNOWN",
      "reconcile",
      "Local pending.json present. Inspect the remote outcome and active writers before retiring this fence.",
    );
  }
  if (e.tag && e.tag !== e.target) {
    return step(
      "CONFLICT",
      "inspect",
      "Tag does not match the release merge. Never move it.",
    );
  }
  if (e.tag && !e.qualified) {
    return step(
      "BLOCKED",
      "inspect",
      "Cannot establish the original qualifying run. Never rebuild this commit.",
    );
  }
  if (e.tag) {
    return publishing(e);
  }
  if (e.integrity || e.page || e.deployment) {
    return step(
      "CONFLICT",
      "inspect",
      "Publication evidence without matching tag. Do not publish.",
    );
  }
  if (e.target) {
    return beforeTag(e);
  }
  return preparation(e);
}
function preparation(e: Evidence) {
  if (e.prState === "open") {
    return step(
      "WAITING",
      "review",
      `Review release PR #${e.pr} at ${e.prHead?.slice(0, 8)}.`,
    );
  }
  if (e.pr || Bun.semver.order(e.version, e.current) <= 0) {
    return step(
      "BLOCKED",
      "inspect",
      "No unique release merge. Check version and PR history.",
    );
  }
  return step(
    "READY",
    "prepare",
    "Prepare a signed version change and seek independent review.",
  );
}
export function names(version: string) {
  return [
    `pi-hand-${version}.tgz`,
    `pi-hand-${version}-npm.tgz`,
    "pi-hand-windows.zip",
  ].flatMap((name) => [name, `${name}.sha256`]);
}

export function guidance(e: Evidence) {
  const step = decide(e);
  if (e.pending) {
    return "Inspect events.jsonl and live evidence. Archive the local fence only after the writer has stopped and the result is known.";
  }
  if (e.gate && !e.tag) {
    return e.gate === `v${e.version}`
      ? "Check the signed tag and all deployment runs. Only compensate an owned reservation if absence is proven and separately approved."
      : "Do not replace another version’s reservation.";
  }
  if (e.tag) {
    return "Never repeat the upload. Verify the original artifact and public bytes. Compare all existing assets before adding missing files.";
  }
  if (e.prState === "open") {
    return "Do not create another PR. Review the current head, not the last recorded head.";
  }
  return step.next;
}

function approval(e: Evidence) {
  if (e.integrity) {
    return step(
      "CONFLICT",
      "inspect",
      "Already present on npm. Do not approve another deployment.",
    );
  }
  if (!e.enabled || e.gate !== `v${e.version}` || !e.signed) {
    return step(
      "BLOCKED",
      "inspect",
      "Reconcile publication gate, enabled state and signed tag before approval.",
    );
  }
  return step(
    "WAITING",
    "approval",
    `Owner approval: v${e.version} to npm (${e.channel}).`,
  );
}
function verification(e: Evidence, deployment: Job) {
  if (e.verify === "success" && e.integrity && e.publish === "success") {
    return published(e);
  }
  const active = [
    "queued",
    "in_progress",
    "waiting",
    "pending",
    "requested",
  ].includes(e.verify ?? deployment.state);
  return step(
    active ? "WAITING" : "FAILED",
    "verify",
    "Check npm propagation, bytes and provenance. Retry verification only. Never republish.",
  );
}
