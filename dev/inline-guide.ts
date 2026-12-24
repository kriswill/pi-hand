import { milestones } from "./guide-milestones.ts";
import type {
  ContextWithSystemEvent,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Profile } from "../src/index.ts";
import { guideBases, protections, simpleHint } from "../src/prompt.ts";
import { reference, simpleAccess } from "../src/context/simple.ts";
import type { Access } from "../src/context/simple.ts";
import type { Guide } from "./guide-config.ts";
import { GuideSettings } from "./guide-settings.ts";

// The comparison arm: asks for a first look instead of showing the reference.
export const opening =
  "Manage your working context so you can stay focused without losing evidence. At the start of a fresh session, make your first tool call Bash with exactly `pictx`, alone. Read its guidance before other work. Later, use it when useful. A resumed, reloaded, forked or compacted session with earlier work is not fresh. Working context is a view of this branch; Pi keeps session history. " +
  protections;
export function renderGuide(config: Guide, access: Access) {
  if (config.guide === "off") {
    return protections;
  }
  // Never substitute the inline reference: a declined or paused edit withdraws
  // the startup instruction and leaves only the fixed protections.
  if (config.guide === "first-call") {
    return access.edit ? opening : protections;
  }
  return [
    "pictx · Working context",
    access.edit ? config.introduction : "",
    "Bare pictx in Bash lists eligible evidence and IDs.",
    ...reference(access),
    ...(access.edit && access.exports
      ? ["Apply only after an approved export of unedited originals."]
      : []),
    ...(access.edit && access.pendingApply
      ? ["Fill only summary in the approved JSON. Group undo is operator-only."]
      : []),
    "Use only listed IDs. Mixed, parallel and protected results stay intact.",
    "Pi keeps session history. " + protections,
  ]
    .filter(Boolean)
    .join("\n");
}
type Messages = ContextWithSystemEvent["messages"];
// Replace only complete preambles this version generates, in the request copy.
// The current one gains the guide. Superseded ones from an installed client
// lose their own pictx sentence, so a request never carries both.
export function projectGuide(
  messages: Messages,
  bases: Set<string>,
  block?: string,
) {
  const active = messages.findLastIndex(
    (m) => m.role === "system" && m.sections?.preamble !== undefined,
  );
  return messages.map((m, i) => {
    if (m.role !== "system" || !m.sections?.preamble) {
      return m;
    }
    const text = m.sections.preamble;
    for (const base of bases) {
      const fixed = base + "\n" + protections;
      const preamble =
        i !== active && text === base + simpleHint(true)
          ? fixed
          : i === active && block && text === fixed
            ? base + "\n" + block
            : undefined;
      if (preamble !== undefined) {
        return { ...m, sections: { ...m.sections, preamble } };
      }
    }
    return m;
  });
}
export function installGuide(p: Profile) {
  const bases = guideBases(p.extra?.hint ?? ""),
    settings = new GuideSettings(p);
  const remind = milestones(p, (ctx, key) => settings.claim(ctx, key));
  p.state.settings = () => settings.label();
  p.state.cue = (ctx) => {
    const config = settings.current(ctx);
    return remind(
      ctx,
      config && config.guide !== "off" ? config.reminders : undefined,
    );
  };
  function block(ctx: ExtensionContext) {
    const config = settings.current(ctx);
    if (!config) {
      return;
    }
    const access = simpleAccess(p, ctx);
    return access && renderGuide(config, access);
  }
  p.state.preview = block;
  p.pi.on("context_with_system", ({ messages }, ctx) => {
    if (!p.enabled()) {
      return;
    }
    settings.checkReminders(ctx);
    if (!p.telemetry.active(ctx)) {
      remind(ctx, undefined);
    }
    return { messages: projectGuide(messages, bases, block(ctx)) };
  });
}
