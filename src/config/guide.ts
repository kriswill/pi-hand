import { milestones } from "./milestones.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Profile } from "../index.ts";
import { compactionHint, protections } from "../prompt.ts";
import { reference, simpleAccess } from "../context/simple.ts";
import type { Access } from "../context/simple.ts";
import { defaults } from "./schema.ts";
import type { Guide } from "./schema.ts";
import { GuideSettings } from "./settings.ts";

// The comparison arm: asks for a first look instead of showing the reference.
export const opening =
  "Manage your working context so you can stay focused without losing evidence. At the start of a fresh session, make your first tool call Bash with exactly `pictx`, alone. Read its guidance before other work. Later, use it when useful. A resumed, reloaded, forked or compacted session with earlier work is not fresh. Working context is a view of this branch; Pi keeps session history. " +
  protections;
export function renderGuide(config: Guide, access: Access, telemetry = false) {
  if (config.guide === "off") {
    return protections;
  }
  // Never substitute the inline reference: a declined or paused edit withdraws
  // the startup instruction and leaves only the fixed protections.
  if (config.guide === "first-call") {
    return access.edit ? opening : protections;
  }
  // A custom introduction or --no-hand-telemetry keeps its instructions as is.
  // A pending signal outlives a declined edit, so explain signals either way.
  const explain = telemetry && config.introduction === defaults.introduction;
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
    // Only the attached standalone client is guided, and it offers /compact.
    explain
      ? compactionHint({ edit: access.edit, signals: true, command: true })
      : "",
    "Pi keeps session history. " + protections,
  ]
    .filter(Boolean)
    .join("\n");
}
export function installGuide(p: Profile) {
  const settings = new GuideSettings(p);
  const remind = milestones(p, (ctx, key) => settings.claim(ctx, key));
  p.state.settings = () => settings.label();
  p.state.guided = (ctx) => settings.guided(ctx);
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
    return access && renderGuide(config, access, p.telemetry.launched());
  }
  p.state.preview = block;
  p.pi.on("context_with_system", (_event, ctx) => {
    if (!p.enabled()) {
      return;
    }
    settings.checkReminders(ctx);
    if (!p.telemetry.active(ctx)) {
      remind(ctx, undefined);
    }
  });
}
