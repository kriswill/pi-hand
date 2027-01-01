// A local report. Shows where values come from, never their wording.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { currentHost } from "./source.ts";
import type { Files, Host } from "./source.ts";
import { printable, resolvePin } from "./resolve.ts";
import type { Access, Row } from "./resolve.ts";
import { clientSettings, merge } from "./schema.ts";
import type { Guide, Origin } from "./schema.ts";

function sources(rows: Array<Row>) {
  return rows.flatMap(({ name, state, path, note, ignored }) => [
    `  ${name.padEnd(9)} ${state.padEnd(8)} ${printable(path ?? note ?? "")}`,
    ...(path && note ? [`  ${" ".repeat(18)} ${printable(note)}`] : []),
    ...(ignored ? [`  ${" ".repeat(18)} Ignored: ${ignored}`] : []),
  ]);
}
function levels(reminders: Guide["reminders"], origin: Origin) {
  if (reminders.size) {
    return [...reminders.keys()].map((n) => `${n}%`).join(", ");
  }
  return origin === "built in" ? "none" : "none (empty table)";
}
type Value = [string, string, Origin];
function values(
  { config, origins }: ReturnType<typeof merge>,
  client: ReturnType<typeof clientSettings>,
) {
  const { guide, introduction, reminders } = config;
  const size = `${introduction.length} characters`;
  const rows: Array<Value> = [
    ["guide", guide, origins.guide],
    ["introduction", size, origins.introduction],
    ["reminders", levels(reminders, origins.reminders), origins.reminders],
    ...Object.entries(client).map(([key, { value, origin }]): Value => [
      key,
      String(value),
      origin,
    ]),
  ];
  return rows.map(
    ([key, text, from]) => `  ${key.padEnd(13)} ${text.padEnd(24)} ${from}`,
  );
}
function environment(pin: Files, host: Host) {
  const notes = [];
  const { XDG_CONFIG_HOME: xdg, PI_HAND_CONFIG: selected } = host.env;
  if (host.platform !== "win32" && xdg && !xdg.startsWith("/")) {
    notes.push("XDG_CONFIG_HOME is relative, so it is ignored.");
  }
  if ("explicit" in pin && pin.via === "--config" && selected !== undefined) {
    notes.push("--config overrides PI_HAND_CONFIG.");
  }
  if (existsSync(join(getAgentDir(), "pi-hand", "config.toml"))) {
    notes.push(
      "The earlier experiment’s file in Pi’s agent directory is not read. Move it by hand if you still want it.",
    );
  }
  return notes;
}
export async function report(pin: Files, access: Access, host = currentHost()) {
  const { rows, layers, problem, pending } = await resolvePin(pin, access);
  const effective = problem ? undefined : merge(layers);
  const outcome = effective
    ? [
        `Effective settings · ${effective.revision}`,
        ...values(effective, clientSettings(layers)),
        "",
        ...(pending
          ? ["The next session asks before using the project file."]
          : []),
        "Predicted from saved Pi trust and approvals. A trusted, saved session in this folder with editable context confirms and applies them.",
      ]
    : [problem, "A new session would stop before contacting a model."];
  const lines = ["Sources", ...sources(rows), "", ...outcome];
  return {
    ok: !problem,
    text: [...lines, ...environment(pin, host)].join("\n"),
  };
}
