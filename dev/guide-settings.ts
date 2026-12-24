// Connects resolved settings to one Pi session: when to read, when to stop.
import type {
  BeforeAgentStartEvent,
  ExtensionContext,
  InputEvent,
} from "@earendil-works/pi-coding-agent";
import { clientAttached, publish } from "../src/client-channel.ts";
import type { Profile } from "../src/index.ts";
import { savedTrust } from "./config-resolve.ts";
import { ConfigSession } from "./config-session.ts";
import type { Operator } from "./config-session.ts";
import { layeredPin, readPin } from "./config-source.ts";
import type { Pin } from "./config-source.ts";
import { personalState } from "./config-state.ts";
import type { Guide } from "./guide-config.ts";

// Everything about this session that is known before its prompt is composed.
function capable(p: Profile, ctx: ExtensionContext) {
  return (
    p.enabled() &&
    p.state.installed &&
    p.simple() &&
    p.writes() &&
    ctx.isProjectTrusted() &&
    !!ctx.sessionManager.getSessionFile() &&
    p.extra?.enabled(ctx) === true &&
    clientAttached(p.pi, ctx)
  );
}
function pinnedFiles(p: Profile): Pin {
  const flag = p.pi.getFlag("hand-settings");
  // Without the launcher, apply its normal rule to this process's directory.
  return typeof flag === "string" ? readPin(flag) : layeredPin(process.cwd());
}
function open(p: Profile) {
  const pin = pinnedFiles(p),
    state = personalState();
  const files = new ConfigSession(pin, { trusted: savedTrust, ...state });
  return { pin, state, files };
}
const decline = "No — your message will still be sent without these settings.";
const approve = "Yes — use these settings and send.";
function operator(ctx: ExtensionContext, ask: boolean): Operator {
  async function confirm(title: string, text: string) {
    const answer = await ctx.ui.select(
      `${title}\n${text}\nEsc cancels sending.`,
      [decline, approve],
      { timeout: 120_000 },
    );
    return answer === decline ? false : answer === approve ? true : undefined;
  }
  return {
    note: (text, kind) => ctx.ui.notify(text, kind),
    confirm: ask && ctx.hasUI ? confirm : undefined,
  };
}

// Reading happens in the input hook, the last point that can stop a prompt.
// The run then keeps one snapshot through steering, retries and follow-ups.
export class GuideSettings {
  private session?: ReturnType<typeof open>;
  private snapshot?: Guide;
  private inert = false;
  private warned = false;
  constructor(private readonly p: Profile) {
    p.pi.on("session_start", () => {
      this.session = undefined;
      this.snapshot = undefined;
      this.inert = false;
      this.warned = false;
    });
    p.pi.on("input", (event, ctx) => this.input(event, ctx));
    p.pi.on("before_agent_start", (event, ctx) => this.begin(event, ctx));
  }
  private load() {
    this.session ??= open(this.p);
    return this.session;
  }
  private async input(event: InputEvent, ctx: ExtensionContext) {
    if (
      event.streamingBehavior ||
      !capable(this.p, ctx) ||
      (await this.load().files.refresh(operator(ctx, true)))
    ) {
      return undefined;
    }
    // Pi reports a handled prompt as success. Tell the client it was not sent.
    publish(ctx.ui, { kind: "unsent", value: "1" });
    return { action: "handled" as const };
  }
  private async begin(
    { messageType }: BeforeAgentStartEvent,
    ctx: ExtensionContext,
  ) {
    if (!capable(this.p, ctx)) {
      this.snapshot = undefined;
      return;
    }
    const { files } = this.load();
    // An extension message can start the first run without any user input.
    if (!files.current && !(await files.refresh(operator(ctx, false)))) {
      ctx.abort();
      return;
    }
    if (messageType === "user" || !this.snapshot) {
      this.snapshot = files.current?.config;
    }
  }
  private warn(ctx: ExtensionContext, reason: string) {
    if (!this.warned) {
      this.warned = true;
      ctx.ui.notify(`pictx reminders unavailable: ${reason}.`, "warning");
    }
  }
  claim(ctx: ExtensionContext, key: string) {
    const result = this.load().state.claim(key);
    if (result === "failed") {
      this.warn(ctx, "cannot write private state");
    }
    return result === "new";
  }
  checkReminders(ctx: ExtensionContext) {
    if (!this.snapshot?.reminders.size || this.snapshot.guide === "off") {
      return;
    }
    if (!this.p.telemetry.requested()) {
      this.warn(ctx, "telemetry is off");
    } else if (!this.p.telemetry.active(ctx) || !this.p.state.policy?.(ctx)) {
      this.warn(ctx, "incompatible model or prompt");
    }
  }
  current(ctx: ExtensionContext) {
    if (capable(this.p, ctx) && this.p.state.policy?.(ctx)) {
      return this.snapshot;
    }
    this.explain(ctx);
    return undefined;
  }
  // A chosen experiment that cannot apply must not look as if it did.
  private explain(ctx: ExtensionContext) {
    if (this.inert || !this.p.enabled() || !("explicit" in this.load().pin)) {
      return;
    }
    this.inert = true;
    ctx.ui.notify(
      "The selected pi-hand configuration has no effect here. It needs a trusted, saved session with Bash, the default prompt and context edits.",
      "warning",
    );
  }
  label() {
    const now = this.session?.files.current;
    if (!now) {
      return "";
    }
    const names = now.layers.map((layer) => layer.origin).join(" + ");
    const stale = this.session?.files.stale ? ", latest edit invalid" : "";
    return ` · settings ${now.revision} (${names || "built in"}${stale})`;
  }
}
