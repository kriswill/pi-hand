// The one resolver. Launch, `config show` and each user turn all call this.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  getAgentDir,
  ProjectTrustStore,
} from "@earendil-works/pi-coding-agent";
import { ConfigProblem, printable, readConfig, sha256 } from "./file.ts";
import type { Kind } from "./file.ts";
import { parseSettings } from "./schema.ts";
import type { Settings } from "./schema.ts";
import type { Files, Layered } from "./source.ts";

export { printable };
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
  // Whether this session works in that folder. Absent before one exists.
  here?: (dir: string) => boolean;
  // Why no project file can be used, whatever is saved.
  barred?: string;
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
export function savedTrust(dir: string, agent = getAgentDir()) {
  try {
    return existsSync(join(agent, "trust.json"))
      ? new ProjectTrustStore(agent).get(dir)
      : null;
  } catch {
    return null;
  }
}
export const projectFolder = (file: string) => dirname(dirname(file));
const barred = (dir: string, access: Access) =>
  access.barred ??
  (access.here?.(dir) === false
    ? "this session works in another folder"
    : undefined);
export function allowed(layer: Layer, access: Access) {
  const dir = projectFolder(layer.path);
  return (
    layer.origin !== "project" ||
    (!barred(dir, access) &&
      access.trusted(dir) === true &&
      access.approved(layer.path) === layer.digest)
  );
}

async function load(path: string, origin: Kind): Promise<Layer | Row> {
  try {
    const text = readConfig(path, origin);
    const settings = await parseSettings(text);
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
async function project(
  { project: path, trust: how }: Layered,
  access: Access,
): Promise<{ value: Layer | Row; pending?: Layer }> {
  if (!path) {
    const note = "no .pi-hand/config.toml in this folder";
    return { value: { name: "project", state: "none", note } };
  }
  const blocked = (note: string): Row => ({
    name: "project",
    state: "blocked",
    path,
    note,
  });
  const dir = projectFolder(path);
  const why = barred(dir, access);
  if (why) {
    return { value: blocked(why) };
  }
  // Decide trust before opening the file.
  const trust = access.trusted(dir);
  if (trust !== true) {
    return {
      value: blocked(
        trust === false
          ? "Pi does not trust this folder"
          : `no saved Pi trust for this folder; ${how ?? "run pi here and use /trust"}`,
      ),
    };
  }
  const value = await load(path, "project");
  if (isLayer(value) && !allowed(value, access)) {
    return {
      value: blocked("these contents are not approved"),
      pending: value,
    };
  }
  return { value };
}
export async function resolvePin(
  pin: Files,
  access: Access,
): Promise<Resolution> {
  if ("explicit" in pin) {
    const value = await load(pin.explicit, "selected");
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
    ? await load(pin.personal, "personal")
    : { name: "personal", state: "none", note: "no absolute user directory" };
  const local = await project(pin, access);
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
