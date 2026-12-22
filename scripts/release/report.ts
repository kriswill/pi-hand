import { readFileSync } from "node:fs";
import { join } from "node:path";
import { clean, url } from "./io.ts";
import { decide } from "./state.ts";
import type { Evidence, Job } from "./state.ts";
function label(job?: Job) {
  return job ? `${job.id} · ${job.state}` : "—";
}
function rows(e: Evidence) {
  return {
    "Release PR": e.pr ? `#${e.pr} · ${e.prState}` : "—",
    "Merge commit": e.target ?? "—",
    Qualification: e.qualified ? `${e.qualified} · passed` : label(e.ci),
    ...(e.active?.length ? { "Active jobs": e.active.join(", ") } : null),
    Validation: label(e.validation),
    "Tag target": e.tag ?? "—",
    Deployment: label(e.deployment),
    "npm upload": e.publish ?? "—",
    "npm verify": e.verify ?? "—",
    "npm channel": `${e.channel} → ${e.channelVersion ?? "—"}`,
    "GitHub Release": e.page
      ? `${e.page} · ${Object.keys(e.assets ?? {}).length}/6 files`
      : "—",
    "Publish gate": gate(e),
  };
}
function gate(e: Evidence) {
  return e.gate === undefined
    ? "unset"
    : e.gate === `v${e.version}`
      ? "this version"
      : "other version";
}
function escape(value: string) {
  return clean(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
export function report(e: Evidence, format: string, step = decide(e)) {
  const title = `pi-hand ${e.version} · ${step.state}`;
  const lines = Object.entries(rows(e));
  const link = e.deployment
    ? `${url}/actions/runs/${e.deployment.id}`
    : undefined;
  if (format === "html") {
    const template = readFileSync(
      join(import.meta.dir, "report.html.in"),
      "utf8",
    );
    const details = lines
      .map(
        ([name, value]) =>
          `<dt>${name}</dt><dd><code>${escape(value)}</code></dd>`,
      )
      .join("");
    const body = `<small>${escape(title)}</small><h1>${escape(step.next)}</h1>${link ? `<a href="${link}">Deployment</a>` : ""}<h2>Observed milestones</h2><dl>${details}</dl><p>Observed ${new Date().toISOString()} · status is not authorization.</p>`;
    return template.replace("{{report}}", () => body);
  }
  if (format === "summary") {
    return `### ${escape(title)}\n\n${escape(step.next)}\n\n| Stage | Observation |\n|:--|:--|\n${lines.map(([k, v]) => `| ${k} | <code>${escape(v)}</code> |`).join("\n")}`;
  }
  return [
    title,
    ...lines.map(([k, v]) => `  ${k.padEnd(16)} ${clean(v)}`),
    "",
    `Next: ${clean(step.next)}`,
    step.action === "approval" ? link : "",
  ]
    .filter(Boolean)
    .join("\n");
}
