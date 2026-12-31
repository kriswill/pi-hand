// A thread for one list that can take long: the project's files, or its sessions. It ends
// with its answer, and what it needed goes with it.
import { parentPort, workerData } from "node:worker_threads";
import { field } from "../src/values.ts";
import { listFiles } from "../tui/at-files.ts";
import { load } from "./wasm-module.ts";
import { describe, nothing, sessions } from "./wasm-scan.ts";

async function work(type: string, path: string, file: string) {
  if (type === "files") {
    const { paths, nested = [] } = await listFiles(process.cwd());
    return { ...nothing, ok: true, names: paths, nested };
  }
  const blood = load(file);
  return type === "sessions" ? sessions(blood, path) : describe(blood, path);
}
const [type = "", path = "", file = ""] = ["type", "path", "module"].map(
  (key) => String(field(workerData, key)),
);
parentPort?.postMessage(await work(type, path, file).catch(() => nothing));
