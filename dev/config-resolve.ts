// The one resolver. Launch, `config show` and each user turn all call this.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  getAgentDir,
  ProjectTrustStore,
} from "@earendil-works/pi-coding-agent";
import { ConfigProblem, readConfig, sha256 } from "./config-file.ts";
import type { Kind } from "./config-file.ts";
import { parseSettings } from "./guide-config.ts";
import type { Settings } from "./guide-config.ts";
import type { Layered, Pin } from "./config-source.ts";

export type Layer = {
  origin: Kind;
  path: string;
  digest: string;
  settings: Settings;
};
export type Row = {
  name: Kind;
  state: "used" | "none" | "ignored" | "blocked" | "invalid";
  path?: string;
  note?: string;
};
export type Access = {
  trusted: (dir: string) => boolean | null;
  approved: (file: string) => string | undefined;
};
export type Resolution = {
  rows: Array<Row>;
  layers: Array<Layer>;
  // An applicable file is unusable. Do not start from other settings instead.
  problem?: string;
  // Valid project contents from a trusted folder, waiting for a decision.
  pending?: Layer;
};
// Pi trusts folders without its own project resources by default. That default
// says nothing about our file, so require a decision someone actually saved.
export function savedTrust(dir: string) {
  const agent = getAgentDir();
  try {
    return existsSync(join(agent, "trust.json"))
      ? new ProjectTrustStore(agent).get(dir)
      : null;
  } catch {
    return null;
  }
}
export const projectFolder = (file: string) => dirname(dirname(file));
export const allowed = (layer: Layer, access: Access) =>
  layer.origin !== "project" ||
  (access.trusted(projectFolder(layer.path)) === true &&
    access.approved(layer.path) === layer.digest);

// Paths can contain anything a repository chooses to put in them.
export const printable = (path: string) =>
  path.replaceAll(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, "�");

function load(path: string, origin: Kind): Layer | Row {
  try {
    const text = readConfig(path, origin);
    const settings = parseSettings(text);
    return { origin, path, digest: sha256(text), settings };
  } catch (error) {
    if (!ConfigProblem.is(error)) {
      throw error;
    }
    const absent = error.missing && origin !== "selected";
    const note = absent ? "no file" : error.message;
    return { name: origin, state: absent ? "none" : "invalid", path, note };
  }
}
const isLayer = (value: Layer | Row): value is Layer => "digest" in value;
function result(rows: Array<Row>, layers: Array<Layer>): Resolution {
  const bad = rows.find((row) => row.state === "invalid");
  return {
    rows,
    layers: bad ? [] : layers,
    problem:
      bad &&
      `The ${bad.name} configuration ${printable(bad.path ?? "")}: ${bad.note}.`,
  };
}
function project(
  { project: path }: Layered,
  access: Access,
): { value: Layer | Row; pending?: Layer } {
  if (!path) {
    const note = "no .pi-hand/config.toml in this checkout";
    return { value: { name: "project", state: "none", note } };
  }
  const blocked = (note: string): Row => ({
    name: "project",
    state: "blocked",
    path,
    note,
  });
  // Decide trust before opening the file.
  const trust = access.trusted(projectFolder(path));
  if (trust !== true) {
    return {
      value: blocked(
        trust === false
          ? "Pi does not trust this checkout"
          : "no saved Pi trust for this checkout; run pi here and use /trust",
      ),
    };
  }
  const value = load(path, "project");
  if (isLayer(value) && !allowed(value, access)) {
    return {
      value: blocked("these contents are not approved"),
      pending: value,
    };
  }
  return { value };
}
export function resolvePin(pin: Pin, access: Access): Resolution {
  if ("explicit" in pin) {
    const value = load(pin.explicit, "selected");
    const note = `${pin.via} selects one complete file`;
    const others = (["personal", "project"] as const).map((name) => ({
      name,
      state: "ignored" as const,
      note,
    }));
    return isLayer(value)
      ? result([used(value), ...others], [value])
      : result([value, ...others], []);
  }
  const personal: Layer | Row = pin.personal
    ? load(pin.personal, "personal")
    : { name: "personal", state: "none", note: "no absolute user directory" };
  const local = project(pin, access);
  const values = [personal, local.value];
  return {
    ...result(
      values.map((v) => (isLayer(v) ? used(v) : v)),
      values.filter(isLayer),
    ),
    pending: local.pending,
  };
}
const used = ({ origin, path }: Layer): Row => ({
  name: origin,
  state: "used",
  path,
});
