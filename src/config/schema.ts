// One file's settings, then the merge. Unset keys inherit; a present reminder
// table replaces the inherited one entirely, so an empty table disables cues.
import { field, isRecord } from "../values.ts";
import { ConfigProblem, sha256 } from "./file.ts";
import { readToml } from "./toml.ts";
import type { Parser } from "./toml.ts";

export type Guide = {
  guide: "off" | "first-call" | "inline";
  introduction: string;
  reminders: Map<number, string>;
};
// What the launcher reads from the user's own file, for itself.
type Client = {
  wasm?: boolean;
  telemetry?: boolean;
  feedback?: boolean;
  edits?: "auto" | "confirm" | "off";
  strategy?: "passive" | "selective";
};
export type Settings = Partial<Guide> & {
  client?: Client;
  /** Names that this version does not use. A later one may. */
  ignored?: Array<string>;
};
export type Origin = "built in" | "selected" | "personal" | "project";

const defaults: Guide = {
  guide: "inline",
  introduction:
    "Keep the evidence you need. Set aside output that no longer helps.",
  reminders: new Map(),
};
function table(value: unknown, name: string) {
  if (!isRecord(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new ConfigProblem(`${name} must be a table`);
  }
  return Object.keys(value);
}
const unknown = (names: Array<string>, known: Array<string>, prefix = "") =>
  names.flatMap((name) =>
    known.includes(name) ? [] : [prefix + (name || '""')],
  );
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
// The approval dialog must show all that reaches the model. Characters that
// draw nothing, or a blank other than a space, could carry a hidden message.
// No Unicode property covers the last five: Braille, hieroglyph, Khitan and
// musical characters that are blank by design.
const invisible =
  /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{DI}\u2800\u{13441}\u{13442}\u{16FE4}\u{1D159}]|(?! )\p{Zs}/u;
function line(value: unknown, name: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new ConfigProblem(`${name} must be non-empty text`);
  }
  if (value.length > 240) {
    throw new ConfigProblem(`${name} is longer than 240 characters`);
  }
  const hidden = invisible.exec(value)?.[0].codePointAt(0);
  if (hidden !== undefined) {
    const code = hidden.toString(16).toUpperCase().padStart(4, "0");
    throw new ConfigProblem(
      `${name} must be one line of visible text, without U+${code}`,
    );
  }
  if (commands.test(value) || /pi-hand\s*:/iu.test(value)) {
    throw new ConfigProblem(
      `${name} names a pictx or pi-hand command; pi-hand adds the available ones`,
    );
  }
  return value.trim();
}
async function toml(text: string, parser?: Parser, origin?: Origin) {
  const root = await readToml(text, parser);
  const names = table(root, "the file");
  // A project chooses none of it, so there the table is like an unknown one.
  const own = origin !== "project";
  const pictx = get(root, "pictx") ?? {};
  const client = own ? get(root, "client") : undefined;
  const keys = ["guide", "introduction", "reminders"];
  const ignored = unknown(table(pictx, "[pictx]"), keys, "pictx.");
  if (client !== undefined) {
    const own = Object.keys(clientDefaults);
    ignored.push(...unknown(table(client, "[client]"), own, "client."));
  }
  ignored.push(...unknown(names, own ? ["pictx", "client"] : ["pictx"]));
  return { pictx, client, ignored };
}
function toggle(value: unknown, name: string) {
  const on = get(value, name);
  if (on !== undefined && typeof on !== "boolean") {
    throw new ConfigProblem(`${name} must be true or false`);
  }
  return on;
}
function clientTable(value: unknown): Client {
  const edits = get(value, "edits");
  if (
    edits !== undefined &&
    edits !== "auto" &&
    edits !== "confirm" &&
    edits !== "off"
  ) {
    throw new ConfigProblem('edits must be "auto", "confirm" or "off"');
  }
  const strategy = get(value, "strategy");
  if (
    strategy !== undefined &&
    strategy !== "passive" &&
    strategy !== "selective"
  ) {
    throw new ConfigProblem('strategy must be "passive" or "selective"');
  }
  return {
    wasm: toggle(value, "wasm"),
    telemetry: toggle(value, "telemetry"),
    feedback: toggle(value, "feedback"),
    edits,
    strategy,
  };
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
export async function parseSettings(
  text: string,
  parser?: Parser,
  origin?: Origin,
): Promise<Settings> {
  const { pictx, client, ignored } = await toml(text, parser, origin);
  const settings: Settings = {};
  if (ignored.length) {
    settings.ignored = ignored;
  }
  if (client !== undefined) {
    settings.client = clientTable(client);
  }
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
const clientDefaults: Required<Client> = {
  wasm: false,
  telemetry: false,
  feedback: false,
  edits: "auto",
  strategy: "passive",
};
export type ClientSettings = {
  [Key in keyof Client]-?: { value: Required<Client>[Key]; origin: Origin };
};
/** What the user's own file says for the launcher. Not part of the identifier. */
export function clientSettings(
  layers: ReadonlyArray<{ origin: Origin; settings: Settings }>,
): ClientSettings {
  function find<Key extends keyof Client>(key: Key) {
    for (const { origin, settings } of layers) {
      const value = settings.client?.[key];
      if (value !== undefined) {
        return { value, origin };
      }
    }
    return { value: clientDefaults[key], origin: "built in" as const };
  }
  return {
    wasm: find("wasm"),
    telemetry: find("telemetry"),
    feedback: find("feedback"),
    edits: find("edits"),
    strategy: find("strategy"),
  };
}
// Same effective settings, same identifier, whichever files supplied them.
function revision({ guide, introduction, reminders: levels }: Guide) {
  const rows = [...levels].sort(([a], [b]) => a - b);
  return sha256(JSON.stringify([1, guide, introduction, rows])).slice(0, 12);
}
