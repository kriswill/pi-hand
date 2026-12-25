// A local report. Shows where values come from, never their wording.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { currentHost } from "./source.ts";
import type { Files, Host } from "./source.ts";
import { printable, resolvePin } from "./resolve.ts";
import type { Access, Row } from "./resolve.ts";
import { merge } from "./schema.ts";
import type { Guide, Origin } from "./schema.ts";

function sources(rows: Array<Row>) {
  return rows.flatMap(({ name, state, path, note }) => [
    `  ${name.padEnd(9)} ${state.padEnd(8)} ${printable(path ?? note ?? "")}`,
    ...(path && note ? [`  ${" ".repeat(18)} ${printable(note)}`] : []),
  ]);
}
function levels(reminders: Guide["reminders"], origin: Origin) {
  if (reminders.size) {
    return [...reminders.keys()].map((n) => `${n}%`).join(", ");
  }
  return origin === "built in" ? "none" : "none (empty table)";
}
function values({ config, origins }: ReturnType<typeof merge>) {
  const { guide, introduction, reminders } = config;
  const size = `${introduction.length} characters`;
  const rows: Array<[keyof Guide, string]> = [
    ["guide", guide],
    ["introduction", size],
    ["reminders", levels(reminders, origins.reminders)],
  ];
  return rows.map(
    ([key, text]) => `  ${key.padEnd(13)} ${text.padEnd(24)} ${origins[key]}`,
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
        ...values(effective),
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
