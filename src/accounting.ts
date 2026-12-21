import type {
  SessionEntry,
  MessageEndEvent,
} from "@earendil-works/pi-coding-agent";

type Message = MessageEndEvent["message"];
type Recorded = Extract<Message, { role: "assistant" }>["usage"];
type Usage = Pick<Recorded, "input" | "output" | "cacheRead" | "cacheWrite"> & {
  cost: Pick<Recorded["cost"], "total" | "totalFromProvider">;
};
type LedgerEntry =
  | {
      type: "message";
      message: { role: Message["role"]; durationMs?: number; usage?: Usage };
    }
  | { type: "usage"; kind?: string; usage?: Usage }
  | { type: "compaction" | "branch_summary"; usage?: Usage }
  | {
      type: Exclude<
        SessionEntry["type"],
        "usage" | "compaction" | "branch_summary" | "message"
      >;
    };
const valid = (n?: number): n is number =>
  n !== undefined && Number.isFinite(n) && n >= 0;
const seconds = (ms: number) => `${(ms / 1000).toFixed(2)}s`;

// Retain only numeric aggregates, never messages, argument objects or response headers.
export class Totals {
  prompts = 0;
  calls = 0;
  extra = 0;
  tools = 0;
  private toolMs = 0;
  private modelMs = 0;
  private missingToolTime = false;
  private missingModelTime = false;
  private input = 0;
  private output = 0;
  private reads = 0;
  private writes = 0;
  private unknown = 0;
  private cost = 0;
  private estimated = false;
  private unpriced = false;
  private unpricedDrafts = 0;

  private add(usage?: Usage, draft = false) {
    // Pi initializes missing usage to all zeros, including on provider errors.
    if (
      !usage ||
      ![usage.input, usage.output, usage.cacheRead, usage.cacheWrite].every(
        valid,
      ) ||
      !(usage.input + usage.output + usage.cacheRead + usage.cacheWrite)
    ) {
      this.unknown++;
    } else {
      this.input += usage.input;
      this.output += usage.output;
      this.reads += usage.cacheRead;
      this.writes += usage.cacheWrite;
    }
    const cost = usage?.cost;
    if (!valid(cost?.total) || (!cost.totalFromProvider && cost.total === 0)) {
      if (draft) {
        this.unpricedDrafts++;
      } else {
        this.unpriced = true;
      }
    } else {
      this.estimated ||= !cost.totalFromProvider;
      this.cost += cost.total;
    }
  }

  record(message: Extract<LedgerEntry, { type: "message" }>["message"]) {
    if (message.role === "user") {
      this.prompts++;
    }
    if (message.role === "assistant") {
      this.calls++;
      this.add(message.usage);
      if (valid(message.durationMs)) {
        this.modelMs += message.durationMs;
      } else {
        this.missingModelTime = true;
      }
    } else if (message.role === "toolResult") {
      this.tools++;
      if (message.usage) {
        this.auxiliary(message.usage);
      }
      if (valid(message.durationMs)) {
        this.toolMs += message.durationMs;
      } else {
        this.missingToolTime = true;
      }
    }
  }

  auxiliary(usage?: Usage, kind?: string) {
    // A local summary need not involve a model at all.
    if (!usage) {
      return;
    }
    this.extra++;
    this.add(usage, kind === "summary-draft");
  }

  private price(unknown = "?") {
    if (this.unpriced || this.calls + this.extra === this.unpricedDrafts) {
      return unknown;
    }
    const subtotal = `${this.estimated ? "~" : ""}$${Number(this.cost.toPrecision(6))}`;
    return this.unpricedDrafts
      ? `${subtotal} + ${this.unpricedDrafts} unreported`
      : subtotal;
  }

  // Same active-branch accounting as /hand stats. Cache reads and writes are
  // subsets of inclusive input. Recorded work is not wall time between prompts.
  snapshot() {
    const n = this.calls + this.extra;
    const input = this.input + this.reads + this.writes;
    const tokens =
      n && this.unknown === n
        ? "tokens ?"
        : `${this.unknown ? "partial " : ""}in ${input} (cached ${this.reads}, written ${this.writes}) out ${this.output}`;
    const work =
      this.missingToolTime || this.missingModelTime
        ? "?"
        : seconds(this.toolMs + this.modelMs);
    return `branch ${tokens} | cost ${this.price()} | work ${work}`;
  }

  describe(label: string) {
    const lines = [label];
    if (this.prompts) {
      lines.push(`prompts ${this.prompts}`);
    }
    if (this.calls) {
      lines.push(
        `calls ${this.calls} (${this.missingModelTime ? "?" : seconds(this.modelMs)})`,
      );
    }
    if (this.tools) {
      lines.push(
        `tools ${this.tools} (${this.missingToolTime ? "?" : seconds(this.toolMs)})`,
      );
    }
    if (this.extra) {
      lines.push(`aux ${this.extra}`);
    }
    const n = this.calls + this.extra;
    if (!n) {
      return lines.length === 1 ? `${label} · no calls` : lines.join(" · ");
    }
    const price = this.price("unknown");
    const usage = this.usage(n);
    return `${lines.join(" · ")}\n  ${usage} · cost ${price}`;
  }
  private usage(n: number) {
    const prompt = this.input + this.reads + this.writes;
    const hit = prompt ? ` (${((100 * this.reads) / prompt).toFixed(1)}%)` : "";
    const usage =
      n === this.unknown
        ? "tokens unknown"
        : `${this.unknown ? "partial " : ""}in ${this.input} · read ${this.reads}${hit} · write ${this.writes} · out ${this.output}`;
    return usage;
  }
}

// getBranch includes pre-compaction ancestors, unlike getMessages. Never walk siblings.
export function branchStats(entries: ReadonlyArray<LedgerEntry>) {
  const session = new Totals();
  let last: Totals | undefined;
  for (const entry of entries) {
    if (entry.type === "message") {
      const m = entry.message;
      session.record(m);
      if (m.role === "assistant") {
        last = new Totals();
      }
      if (m.role === "assistant" || m.role === "toolResult") {
        last?.record(m);
      }
    } else if (
      entry.type === "usage" ||
      entry.type === "compaction" ||
      entry.type === "branch_summary"
    ) {
      session.auxiliary(
        entry.usage,
        entry.type === "usage" ? entry.kind : undefined,
      );
    }
  }
  return { session, last };
}

export class Run {
  readonly totals = new Totals();
  private readonly start = performance.now();
  private end?: number;
  private outcome = "active";
  private stop?: string;

  get active() {
    return this.end === undefined;
  }
  record(message: Message) {
    this.totals.record(message);
    if (message.role === "assistant") {
      this.stop = message.stopReason;
    }
  }
  settle(aborted: boolean) {
    this.end = performance.now();
    this.outcome = aborted ? "aborted" : (this.stop ?? "settled");
  }
  describe() {
    const elapsed = seconds((this.end ?? performance.now()) - this.start);
    return this.totals.describe(`Run ${this.outcome} · ${elapsed} wall`);
  }
}
