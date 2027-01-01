// Per-session state: last valid settings, project approval and local notices.
import { ConfigProblem } from "./file.ts";
import { allowed, ignoredIn, printable, resolvePin } from "./resolve.ts";
import type { Access, Layer, Resolution } from "./resolve.ts";
import type { Files } from "./source.ts";
import { merge } from "./schema.ts";
import type { Settings } from "./schema.ts";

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
export const approvalTitle = "Use this project’s pi-hand settings?";
export const approvalText = ({ path, settings }: Layer) =>
  `${printable(path)}\n\n${describe(settings)}\n\nThis text guides the model. It does not grant tools or approvals. Another version of the file asks again, unless you already decided on it.`;

// Why this send stops although the settings themselves may be valid.
type Held = { held: string; kind: "info" | "warning" };
const dismissed: Held = {
  held: "Project settings dialog dismissed.",
  kind: "info",
};
// Yes means these exact contents. Never send with anything else instead.
function honored(chosen: Layer, next: Resolution): Resolution | Held {
  if (
    next.layers.some(
      (l) => l.path === chosen.path && l.digest === chosen.digest,
    )
  ) {
    return next;
  }
  const note = next.rows.find((row) => row.name === "project")?.note;
  const held = next.pending
    ? "The project settings changed while the dialog was open."
    : (next.problem ?? `Project settings not used: ${note}.`);
  return { held, kind: "warning" };
}

const guidance = (layers: Array<Layer>) =>
  (["guide", "introduction", "reminders"] as const).filter((name) =>
    layers.some(({ settings }) => settings[name] !== undefined),
  );
export class ConfigSession {
  // The last valid settings. Undefined until this session has read some.
  current?: Snapshot;
  // A newer edit is unusable and has been reported once.
  stale = false;
  /** What the selected file says to the model, for a session that does not use it. */
  private unused: Array<string> = [];
  private declined?: string;
  private told?: string;
  private readonly warned = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  constructor(
    private readonly pin: Files,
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
    const next = await this.decide(
      await resolvePin(this.pin, this.store),
      operator,
    );
    if ("held" in next) {
      operator.note(`${next.held} Nothing was sent.`, next.kind);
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
  private async decide(
    next: Resolution,
    operator: Operator,
  ): Promise<Resolution | Held> {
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
      return dismissed;
    }
    if (answer === undefined) {
      return dismissed;
    }
    if (!answer) {
      this.declined = pending.digest;
      return next;
    }
    try {
      this.store.approve(pending.path, pending.digest);
    } catch (error) {
      const why = ConfigProblem.is(error)
        ? error.message
        : "cannot write private state";
      return {
        held: `Could not save the approval: ${why}.`,
        kind: "warning",
      };
    }
    // Read again. An edit made during the dialog was not what they approved.
    return honored(pending, await resolvePin(this.pin, this.store));
  }
  /** For a session that uses no guidance. The launcher read the user's own file all the
   * same, for the client. Without its path, a project's file is never opened. */
  async warnIgnored(operator: Operator) {
    const { pin } = this;
    const own = "explicit" in pin ? pin : { personal: pin.personal };
    const { layers } = await resolvePin(own, this.store);
    if (layers.length) {
      this.unused = guidance(layers);
    }
    this.nameIgnored(layers, operator);
  }
  /** The settings for the model that the files have. */
  guidance() {
    return this.current ? guidance(this.current.layers) : this.unused;
  }
  private nameIgnored(layers: Array<Layer>, operator: Operator) {
    for (const layer of layers) {
      const ignored = ignoredIn(layer);
      const text = `Ignored in ${printable(layer.path)}: ${ignored}`;
      if (ignored && !this.warned.has(text)) {
        this.warned.add(text);
        operator.note(text, "warning");
      }
    }
  }
  private explain({ rows, layers }: Resolution, operator: Operator) {
    this.nameIgnored(layers, operator);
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
        "Project pi-hand settings withdrawn: trust was removed or another version was approved.",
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
