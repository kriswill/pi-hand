// Per-session state: last valid settings, project approval and local notices.
import { ConfigProblem } from "./config-file.ts";
import { allowed, printable, resolvePin } from "./config-resolve.ts";
import type { Access, Layer, Resolution } from "./config-resolve.ts";
import type { Pin } from "./config-source.ts";
import { merge } from "./guide-config.ts";
import type { Settings } from "./guide-config.ts";

export type Operator = {
  // Absent when nobody can answer. Never treated as consent.
  confirm?: (title: string, message: string) => Promise<boolean | undefined>;
  note: (text: string, kind: "info" | "warning" | "error") => void;
};
type Store = Access & { approve: (file: string, digest: string) => void };
type Snapshot = ReturnType<typeof merge> & { layers: Array<Layer> };

function describe({ guide, introduction, reminders }: Settings) {
  const rows = [];
  if (guide !== undefined) {
    rows.push(`Guide: ${guide}`);
  }
  if (introduction !== undefined) {
    rows.push(`Introduction: ${introduction}`);
  }
  if (reminders !== undefined) {
    rows.push(
      reminders.size
        ? "Reminders (replace all personal ones):"
        : "Reminders: none (turns off personal ones)",
      ...Array.from(reminders, ([level, text]) => `${level}%  ${text}`),
    );
  }
  return rows.length ? rows.join("\n") : "No settings.";
}
export const approvalTitle = "Use this checkout’s pi-hand settings?";
export const approvalText = ({ path, settings }: Layer) =>
  `${printable(path)}\n\n${describe(settings)}\n\nThis text guides the model. It does not grant tools or approvals. Any change to the file asks again.`;

export class ConfigSession {
  // The last valid settings. Undefined until this session has read some.
  current?: Snapshot;
  // A newer edit is unusable and has been reported once.
  stale = false;
  private declined?: string;
  private told?: string;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly pin: Pin,
    private readonly store: Store,
  ) {}
  // One at a time: overlapping prompts must not overlap approval dialogs.
  // False stops this send, including when the operator dismissed approval.
  refresh(operator: Operator) {
    const turn = this.queue.then(() => this.read(operator));
    this.queue = turn.catch(() => undefined);
    return turn;
  }
  private accept(layers: Array<Layer>) {
    this.current = { ...merge(layers), layers };
    return this.current;
  }
  private async read(operator: Operator) {
    const next = await this.decide(resolvePin(this.pin, this.store), operator);
    if (!next) {
      operator.note(
        "Checkout settings dialog dismissed. Nothing was sent.",
        "info",
      );
      return false;
    }
    if (!next.problem) {
      this.stale = false;
      this.accept(next.layers);
      this.explain(next, operator);
      return true;
    }
    if (this.current) {
      this.keep(this.current, next.problem, operator);
      return true;
    }
    operator.note(`${next.problem} Nothing was sent.`, "error");
    return false;
  }
  private async decide(next: Resolution, operator: Operator) {
    const { pending } = next;
    if (
      !pending ||
      next.problem ||
      !operator.confirm ||
      pending.digest === this.declined
    ) {
      return next;
    }
    let answer;
    try {
      answer = await operator.confirm(approvalTitle, approvalText(pending));
    } catch {
      return undefined;
    }
    if (answer === undefined) {
      return undefined;
    }
    if (!answer) {
      this.declined = pending.digest;
      return next;
    }
    try {
      this.store.approve(pending.path, pending.digest);
    } catch (error) {
      const why = ConfigProblem.is(error) ? `: ${error.message}` : "";
      operator.note(`Could not save the approval${why}.`, "warning");
      return next;
    }
    // Read again. An edit made during the dialog was not what they approved.
    return resolvePin(this.pin, this.store);
  }
  private explain({ rows }: Resolution, operator: Operator) {
    const row = rows.find((r) => r.state === "blocked");
    const text = row && `Project pi-hand settings not used: ${row.note}.`;
    if (text && text !== this.told) {
      operator.note(text, "info");
    }
    this.told = text;
  }
  // A bad edit keeps the last valid settings, but never a layer whose trust
  // or approval has since been withdrawn.
  private keep(last: Snapshot, problem: string, operator: Operator) {
    const layers = last.layers.filter((layer) => allowed(layer, this.store));
    if (layers.length < last.layers.length) {
      operator.note(
        "Project pi-hand settings withdrawn: trust or approval was removed.",
        "warning",
      );
      last = this.accept(layers);
    }
    if (!this.stale) {
      this.stale = true;
      operator.note(
        `${problem} Keeping the last valid settings (${last.revision}).`,
        "warning",
      );
    }
  }
}
