// One file's settings, then the merge. Unset keys inherit; a present reminder
// table replaces the inherited one entirely, so an empty table disables cues.
import { field, isRecord } from "../src/values.ts";
import { ConfigProblem, sha256 } from "./config-file.ts";

export type Guide = {
  guide: "off" | "first-call" | "inline";
  introduction: string;
  reminders: Map<number, string>;
};
export type Settings = Partial<Guide>;
export type Origin = "built in" | "selected" | "personal" | "project";

const defaults: Guide = {
  guide: "inline",
  introduction:
    "Keep the evidence you need. Set aside output that no longer helps.",
  reminders: new Map(),
};
function table(value: unknown, name: string, allowed?: Array<string>) {
  if (!isRecord(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new ConfigProblem(`${name} must be a table`);
  }
  const names = Object.keys(value);
  if (allowed && !names.every((key) => allowed.includes(key))) {
    throw new ConfigProblem(
      `unknown key in ${name}; expected ${allowed.join(", ")}`,
    );
  }
  return names;
}
function get(value: unknown, key: string) {
  const item = field(value, key);
  if (item === undefined && isRecord(value) && Object.hasOwn(value, key)) {
    throw new ConfigProblem(`${key} has an unsupported type`);
  }
  return item;
}
// Ordinary prose may mention pictx. Command names and pi-hand's own markers
// belong to the renderer, which knows what this session can actually do.
const commands =
  /\bpictx[\s`'"*_:=-]+(?:status|verify|list|find|review|impact|inspect|evidence|images?|export|apply|summarize|exclude|restore|read|search|tidy|system-prompt)\b/iu;
function line(value: unknown, name: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigProblem(`${name} must be non-empty text`);
  }
  if (value.length > 240) {
    throw new ConfigProblem(`${name} is longer than 240 characters`);
  }
  if (/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new ConfigProblem(`${name} must be one line of visible text`);
  }
  if (commands.test(value) || /pi-hand\s*:/iu.test(value)) {
    throw new ConfigProblem(
      `${name} names a pictx or pi-hand command; pi-hand adds the available ones`,
    );
  }
  return value.trim();
}
function toml(text: string) {
  try {
    const root: unknown = Bun.TOML.parse(text);
    table(root, "the file", ["pictx"]);
    return get(root, "pictx") ?? {};
  } catch (error) {
    if (ConfigProblem.is(error)) {
      throw error;
    }
    // Bun's message can quote the file, and its line number is our own source.
    throw new ConfigProblem("is not valid TOML");
  }
}
function reminders(value: unknown) {
  const names = table(value, "[pictx.reminders]");
  if (names.length > 12) {
    throw new ConfigProblem("[pictx.reminders] has more than 12 levels");
  }
  const levels = new Map<number, string>();
  for (const name of names.sort((a, b) => Number(a) - Number(b))) {
    if (!/^[1-9]\d?$/u.test(name)) {
      throw new ConfigProblem(
        "[pictx.reminders] keys must be whole percentages from 1 to 99",
      );
    }
    levels.set(Number(name), line(get(value, name), `reminder ${name}`));
  }
  return levels;
}
export function parseSettings(text: string): Settings {
  const pictx = toml(text);
  table(pictx, "[pictx]", ["guide", "introduction", "reminders"]);
  const settings: Settings = {};
  const guide = get(pictx, "guide"),
    introduction = get(pictx, "introduction"),
    levels = get(pictx, "reminders");
  if (guide !== undefined) {
    if (guide !== "inline" && guide !== "first-call" && guide !== "off") {
      throw new ConfigProblem('guide must be "inline", "first-call" or "off"');
    }
    settings.guide = guide;
  }
  if (introduction !== undefined) {
    settings.introduction = line(introduction, "introduction");
  }
  if (levels !== undefined) {
    settings.reminders = reminders(levels);
  }
  return settings;
}

export function merge(
  layers: ReadonlyArray<{ origin: Origin; settings: Settings }>,
) {
  const config: Guide = { ...defaults };
  const origins: Record<keyof Guide, Origin> = {
    guide: "built in",
    introduction: "built in",
    reminders: "built in",
  };
  for (const { origin, settings } of layers) {
    if (settings.guide !== undefined) {
      config.guide = settings.guide;
      origins.guide = origin;
    }
    if (settings.introduction !== undefined) {
      config.introduction = settings.introduction;
      origins.introduction = origin;
    }
    if (settings.reminders !== undefined) {
      config.reminders = settings.reminders;
      origins.reminders = origin;
    }
  }
  return { config, origins, revision: revision(config) };
}
// Same effective settings, same identifier, whichever files supplied them.
function revision({ guide, introduction, reminders: levels }: Guide) {
  const rows = [...levels].sort(([a], [b]) => a - b);
  return sha256(JSON.stringify([1, guide, introduction, rows])).slice(0, 12);
}
