// Connects resolved settings to one Pi session: when to read, when to stop.
import { resolve } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import type {
  BeforeAgentStartEvent,
  ExtensionContext,
  InputEvent,
} from "@earendil-works/pi-coding-agent";
import { clientAttached, publish } from "../client-channel.ts";
import type { Profile } from "../index.ts";
import { printable, savedTrust } from "./resolve.ts";
import { ConfigSession } from "./session.ts";
import type { Operator } from "./session.ts";
import { pinFlag, readPin } from "./source.ts";
import type { Pin, Places } from "./source.ts";
import { personalState } from "./state.ts";
import type { Guide } from "./schema.ts";

// Everything about this session that is known before its prompt is composed.
function capable(p: Profile, ctx: ExtensionContext) {
  return (
    p.enabled() &&
    p.state.installed &&
    p.simple() &&
    p.writes() &&
    ctx.isProjectTrusted() &&
    !!ctx.sessionManager.getSessionFile() &&
    clientAttached(p.pi, ctx)
  );
}
// Our launchers pass the files with every session that can use them. Choosing
// some here instead could follow a project's .env.
const unpinned: Pin = {
  unread:
    "This session was started without them, for example with --no-session. Start pi-hand again to use them.",
};
function pinnedFiles(p: Profile): Pin {
  const flag = p.pi.getFlag(pinFlag.slice(2));
  return typeof flag === "string" ? readPin(flag) : unpinned;
}
// Another profile has its own trust decisions, and may not be the user's.
function otherProfile({ agent }: Places) {
  const own = resolve(getAgentDir());
  return own === agent
    ? undefined
    : `the pi on PATH uses another profile folder, ${printable(own)}, than pi-hand, ${printable(agent)}`;
}
// A drive letter's case is not a different Windows folder.
const folder = (path: unknown) =>
  typeof path === "string" && process.platform === "win32"
    ? path.replace(/^[a-z]:/u, (drive) => drive.toUpperCase())
    : path;
function open(p: Profile, ctx: ExtensionContext) {
  const pin = pinnedFiles(p);
  if ("unread" in pin) {
    return { pin, state: personalState(undefined) };
  }
  const state = personalState(pin.state);
  const manager = ctx.sessionManager;
  // Resuming or switching can move a session. Its project does not follow.
  const places = [ctx.cwd, manager.getCwd(), manager.getHeader()?.cwd];
  const files = new ConfigSession(pin, {
    trusted: (dir) => savedTrust(dir, pin.agent),
    barred: otherProfile(pin),
    here: (dir) => places.every((place) => folder(place) === folder(dir)),
    ...state,
  });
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

/** Only about what is for the model. The launcher has used the rest. */
const idle = (names: Array<string>) =>
  names.length
    ? `The selected pi-hand configuration sets ${names.join(", ").replace(/, (?=[^,]*$)/u, " and ")}. That has no effect here: it needs a trusted, saved session with Bash, the default prompt and context edits.`
    : undefined;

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
  private load(ctx: ExtensionContext) {
    this.session ??= open(this.p, ctx);
    return this.session;
  }
  // The settings of a session that can use them.
  private files(ctx: ExtensionContext) {
    return capable(this.p, ctx) ? this.load(ctx).files : undefined;
  }
  // Decides the saved preamble, before anything is read.
  guided(ctx: ExtensionContext) {
    return !!this.files(ctx);
  }
  private async input(event: InputEvent, ctx: ExtensionContext) {
    if (event.streamingBehavior) {
      return undefined;
    }
    const files = this.files(ctx);
    if (!files) {
      await this.look(ctx);
      return undefined;
    }
    if (await files.refresh(operator(ctx, true))) {
      return undefined;
    }
    // Pi reports a handled prompt as success. Tell the client it was not sent.
    publish(ctx.ui, { kind: "unsent", value: "1" });
    return { action: "handled" as const };
  }
  /** Only where a launcher has chosen files, and read them. */
  private async look(ctx: ExtensionContext) {
    if (!("unread" in pinnedFiles(this.p))) {
      await this.load(ctx).files?.warnIgnored(operator(ctx, false));
    }
  }
  private async begin(
    { messageType }: BeforeAgentStartEvent,
    ctx: ExtensionContext,
  ) {
    const files = this.files(ctx);
    if (!files) {
      this.snapshot = undefined;
      // An extension message has not been through the input hook.
      if (messageType !== "user") {
        await this.look(ctx);
      }
      return;
    }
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
    const result = this.load(ctx).state.claim(key);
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
      this.warn(ctx, "telemetry is off; start with --hand-telemetry");
    } else if (!this.p.telemetry.active(ctx) || !this.p.state.policy?.(ctx)) {
      this.warn(ctx, "incompatible model or prompt");
    }
  }
  current(ctx: ExtensionContext) {
    if (this.files(ctx) && this.p.state.policy?.(ctx)) {
      return this.snapshot;
    }
    this.explain(ctx);
    return undefined;
  }
  // A chosen experiment that cannot apply must not look as if it did.
  private explain(ctx: ExtensionContext) {
    if (this.inert || !this.p.enabled()) {
      return;
    }
    const { pin, files } = this.load(ctx);
    if (pin === unpinned && !capable(this.p, ctx)) {
      return;
    }
    const text =
      "unread" in pin
        ? `pi-hand settings are off. ${pin.unread}`
        : "explicit" in pin
          ? idle(files?.guidance() ?? [])
          : undefined;
    if (text) {
      this.inert = true;
      ctx.ui.notify(text, "warning");
    }
  }
  label() {
    if (this.session && !this.session.files) {
      return " · settings off";
    }
    const now = this.session?.files?.current;
    if (!now) {
      return "";
    }
    const names = now.layers.map((layer) => layer.origin).join(" + ");
    const stale = this.session?.files?.stale ? ", latest edit invalid" : "";
    return ` · settings ${now.revision} (${names || "built in"}${stale})`;
  }
}
