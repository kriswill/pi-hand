import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { present } from "../../src/values.ts";
import {
  cleanup,
  pageText,
  pin,
  releasePage,
  validateOrTag,
  requireChannel,
} from "./actions.ts";
import { inspect, stage, verify } from "./assets.ts";
import { clean, git, requireThat, sha, temp, versionOf } from "./io.ts";
import { directory, event, guarded, pending, save } from "./journal.ts";
import { diagnosis, observe } from "./observe.ts";
import { openPr } from "./pr.ts";
import { notes, prepare } from "./prepare.ts";
import { report } from "./report.ts";
import { decide, guidance } from "./state.ts";
import type { Evidence } from "./state.ts";
const read = [
  "status",
  "plan",
  "qualify",
  "recover",
  "diagnose",
  "inspect",
  "verify",
  "assets",
  "audit",
  "notes",
  "report",
];
const write = [
  "prepare",
  "pr",
  "validate",
  "tag",
  "draft",
  "repair",
  "publish-page",
  "cleanup",
];
const help = `bun run release COMMAND [VERSION] [options]
Observe: ${read.join(", ")}
Gated:   ${write.join(", ")}
Default: status of main. --json | --summary | --html; --record writes private evidence.
status|qualify --watch [--timeout 120]   diagnose --run ID   notes VERSION --previous VERSION
prepare VERSION --file BULLETS   pr VERSION --file BODY --expect REVIEWED_SHA
For RC validation and tagging specify --channel next or --channel latest.
Remote commands require --expect FULL_SHA; draft, repair and publish-page require --file NOTES.
Every gated command previews unless --apply. Use only with specific authorization.
See docs/PUBLISHING.md for prerequisites, recovery and immutable boundaries.`;
const bool = { type: "boolean" } as const;
const string = { type: "string" } as const;
export function options(args: Array<string>) {
  const { values: v, positionals } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      json: bool,
      html: bool,
      summary: bool,
      watch: bool,
      timeout: string,
      record: bool,
      "dry-run": bool,
      apply: bool,
      expect: string,
      channel: string,
      file: string,
      previous: string,
      run: string,
      help: bool,
      explain: bool,
    },
  });
  const [command = "status", version] = positionals;
  requireThat(
    positionals.length <= 2 && [...read, ...write].includes(command),
    help,
  );
  requireThat(
    !v.apply || (!v["dry-run"] && write.includes(command) && version),
    "Use --apply only on one explicit version and mutation, never with --dry-run",
  );
  requireThat(
    !v.watch || ["status", "qualify"].includes(command),
    "Only observations may be watched",
  );
  requireThat(!v["dry-run"] || !v.record, "Dry runs cannot write receipts");
  requireThat(
    [v.json, v.summary, v.html].filter(Boolean).length <= 1,
    "Select one output format",
  );
  const timeout = watchSeconds(v.timeout);
  rejectDuplicates(args);
  if (!v.help) {
    preflight(command, v);
  }
  return {
    ...v,
    timeout,
    command,
    version: versionOfOptional(version),
    format: formatOf(v),
  };
}
function preflight(
  command: string,
  v: { file?: string; summary?: boolean; html?: boolean },
) {
  if (v.html || v.summary) {
    requireThat(
      ["report", "status", "qualify", "recover", "plan"].includes(command),
      "Select JSON or text for this operation",
    );
  }
  if (["prepare", "pr", "draft", "repair", "publish-page"].includes(command)) {
    requireThat(
      v.file && readFileSync(v.file, "utf8").trim(),
      "Expected --file with reviewed contents",
    );
  }
}
function rejectDuplicates(args: Array<string>) {
  const flags = args.flatMap((arg) =>
    arg.startsWith("--") ? [arg.split("=")[0]] : [],
  );
  requireThat(flags.length === new Set(flags).size, "Do not repeat options");
}
function formatOf(v: { json?: boolean; html?: boolean; summary?: boolean }) {
  return v.json ? "json" : v.html ? "html" : v.summary ? "summary" : "text";
}
function watchSeconds(value?: string) {
  const timeout = Number(value ?? 120);
  requireThat(
    Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 3600,
    "Timeout range: 1–3600 seconds",
  );
  return timeout;
}
function versionOfOptional(value?: string) {
  return value === undefined ? undefined : versionOf(value);
}
type Options = ReturnType<typeof options>;
function output(value: unknown) {
  process.stdout.write(
    (typeof value === "string" ? value : JSON.stringify(value, null, 2)) + "\n",
  );
}
function inspectOnly(e: Evidence, o: Options) {
  switch (o.command) {
    case "notes":
      return notes(
        e.version,
        present(o.previous),
        git("show", `${sha(present(e.target))}:docs/CHANGELOG.md`),
        e.channel,
      );
    case "inspect":
      return temp((d) => inspect(e, d));
    case "verify":
      return temp((d) => verify(e, d));
    case "assets":
      return temp((d) => stage(e, d));
    case "audit": {
      const audit = temp((d) => stage(e, d));
      requireThat(
        e.page === "public" && e.latest !== false && audit.missing.length === 0,
        "Incomplete public release",
      );
      return audit;
    }
    default:
      return undefined;
  }
}
function mutate(e: Evidence, o: Options) {
  const cmd = o.command;
  requireThat(!e.pending, "Inspect pending.json before proceeding");
  if (cmd === "prepare") {
    requireThat(decide(e).action === "prepare", decide(e).next);
    return prepare(e, present(o.file), !!o.apply);
  }
  const expected = sha(present(o.expect));
  if (cmd === "tag" || cmd === "validate") {
    requireChannel(e, o.channel);
  }
  if (cmd !== "pr") {
    pin(e, cmd, expected);
  }
  const page = ["draft", "repair", "publish-page"].includes(cmd)
    ? pageText(e.version, present(o.file))
    : "";
  if (!o.apply) {
    return {
      preview: cmd,
      expected,
      version: e.version,
      channel: e.channel,
      next: decide(e).next,
    };
  }
  const intent = cmd === "pr" ? { ...e, prHead: expected } : e;
  return guarded(directory(e.version), intent, cmd, () => {
    switch (cmd) {
      case "pr":
        return openPr(e, expected, present(o.file));
      case "validate":
      case "tag":
        return validateOrTag(e, cmd, expected, (id) =>
          event(directory(e.version), `dispatched:${id}`, intent),
        );
      case "cleanup":
        return cleanup(e, expected);
      default:
        return releasePage(e, cmd, expected, page);
    }
  });
}
function display(e: Evidence, o: Options) {
  const result = write.includes(o.command) ? mutate(e, o) : inspectOnly(e, o);
  const current = afterAction(e, o);
  return show(current, o, result);
}
function afterAction(e: Evidence, o: Options) {
  return o.apply && o.command !== "prepare" ? observe(e.version) : e;
}
function show(e: Evidence, o: Options, result: unknown) {
  const step = decide(e);
  if (o.command === "audit" && step.action === "audit") {
    step.state = "COMPLETE";
    step.next = "Verified public assets, registry bytes and provenance.";
  }
  const explain = o.explain || ["recover", "plan"].includes(o.command);
  const snapshot = {
    observedAt: new Date().toISOString(),
    ...e,
    ...step,
    guidance: explain ? guidance(e) : undefined,
  };
  const view = report(e, o.format, step);
  if (o.record) {
    const dir = directory(e.version);
    save(dir, "release.json", JSON.stringify(snapshot, null, 2) + "\n");
    event(dir, "observed", e);
    save(dir, "report.html", report(e, "html", step));
    if (["assets", "inspect", "verify", "audit"].includes(o.command)) {
      save(dir, "checksums.json", JSON.stringify(result, null, 2) + "\n");
    }
  }
  if (o.format === "json") {
    output({ ...snapshot, result });
  } else if (result !== undefined) {
    output(result);
  } else {
    output(view);
    if (explain && o.format === "text" && guidance(e) !== step.next) {
      output(guidance(e));
    }
  }
  return step;
}
async function main(o: Options) {
  if (o.help) {
    output(help);
    return;
  }
  if (o.command === "diagnose") {
    const id = Number(o.run);
    requireThat(Number.isSafeInteger(id) && id > 0, "Expected --run ID");
    const jobs = diagnosis(id);
    output(
      o.json
        ? { id, jobs }
        : jobs
            .map(
              (j) =>
                `${j.name} · ${j.state}${j.steps.length ? " · " + j.steps.join(", ") : ""}`,
            )
            .join("\n"),
    );
    return;
  }
  if (write.includes(o.command)) {
    requireThat(o.version, "Specify the exact version");
  }
  await watch(o);
}
function qualificationBlocked(o: Options, e: Evidence, state: string) {
  return (
    o.command === "qualify" && !e.qualified && (!o.watch || state !== "WAITING")
  );
}
async function watch(o: Options) {
  const deadline = Date.now() + o.timeout * 1000;
  let version = o.version;
  do {
    const e = observe(version);
    version = e.version;
    e.pending = pending(version);
    const step = display(e, o);
    if (qualificationBlocked(o, e, step.state)) {
      process.exitCode = 1;
      return;
    }
    if (
      !o.watch ||
      step.state !== "WAITING" ||
      step.action === "approval" ||
      (o.command === "qualify" && e.qualified)
    ) {
      return;
    }
    if (Date.now() + 15_000 >= deadline) {
      process.exitCode = 2;
      return;
    }
    await Bun.sleep(15_000);
  } while (Date.now() < deadline);
  process.exitCode = 2;
}
if (import.meta.main) {
  try {
    await main(options(process.argv.slice(2)));
  } catch (error) {
    const message = clean(
      error instanceof Error ? error.message : "Unknown release error",
    );
    if (process.argv.includes("--json")) {
      output({ state: "UNKNOWN", message });
    } else {
      process.stderr.write(`Stopped: ${message}\n`);
    }
    process.exitCode = 1;
  }
}
