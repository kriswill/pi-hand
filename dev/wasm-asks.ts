// What the client module asks for, because WebAssembly has no files and no clipboard.
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { field, objectJSON } from "../src/values.ts";
import { remote } from "./wasm-start.ts";

const string = (value: unknown) => (typeof value === "string" ? value : "");

export function agentFolder(set = process.env.PI_CODING_AGENT_DIR ?? "") {
  return set === "~" || set.startsWith("~/")
    ? join(homedir(), set.slice(1))
    : resolve(set || join(homedir(), ".pi/agent"));
}
// At once: what the screen says next is that it is done.
function save(name: string, text: string) {
  const file = join(agentFolder(), name);
  const next = `${file}.${process.pid}`;
  writeFileSync(next, text, { mode: 0o600 });
  renameSync(next, file);
}
async function copy(text: string) {
  if (remote()) {
    return false;
  }
  // Pi knows every clipboard, but takes long to load.
  const { copyToClipboard } = await import("@earendil-works/pi-coding-agent");
  await copyToClipboard(text);
  return true;
}
/** The names beside a file, also if it is not there itself. */
const beside = (path: string) => readdir(dirname(path)).catch(() => []);

/** Whether it worked, and the names that the client needs, if any. */
async function work(type: string, path: string, text: string) {
  switch (type) {
    case "exists":
      return { ok: existsSync(path), names: await beside(path) };
    case "save-theme":
      save("pi-hand-theme.json", text);
      return { ok: true, names: [] };
    case "save-model":
      save("pi-hand-model.json", text);
      return { ok: true, names: [] };
    case "copy":
      return { ok: await copy(text), names: [] };
    default:
      // Not in this trial.
      return { ok: false, names: [] };
  }
}
/** Does what a request says. A refusal is an answer too. */
export async function answer(request: string) {
  const all = objectJSON(request);
  const ask = field(all, "ask");
  const [type, path, text] = ["type", "path", "text"].map((key) =>
    string(field(ask, key)),
  );
  const done = await work(type ?? "", path ?? "", text ?? "").catch(() => ({
    ok: false,
    names: [],
  }));
  return JSON.stringify({ id: field(all, "id"), ...done });
}
