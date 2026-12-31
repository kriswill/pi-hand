// Asks the new client what it decides and draws, without a terminal. CHECK_WASM names
// blood/wasm/check, compiled: scripts/blood-build.ts does that.
import assert from "node:assert/strict";
import type { JsonObject } from "../src/values.ts";
import { bridge, loader } from "../tui/blood.ts";

const file = process.env.CHECK_WASM;
if (!file) {
  throw Error(
    "CHECK_WASM has to name check.wasm. docs/DEVELOPMENT.md says how to build it.",
  );
}
const call = bridge(loader(file));
/** So many at once: their answers all have to fit in the module's memory. */
const some = 500;
function lines(name: string, asks: Array<string>) {
  const out: Array<string> = [];
  for (let i = 0; i < asks.length; i += some) {
    const part = asks.slice(i, i + some);
    const text = new TextEncoder().encode(`${part.join("\n")}\n`);
    const said = new TextDecoder().decode(call(name, text, 1_048_576));
    out.push(...said.replace(/\n$/u, "").split("\n"));
  }
  assert.equal(out.length, asks.length);
  return out;
}
/** What it answers to each question of blood/client/check.blood. */
export function answersTo(asks: Array<JsonObject>) {
  const said = lines(
    "check_lists",
    asks.map((ask) => JSON.stringify(ask)),
  );
  return said.map((line) => {
    const answer: unknown = JSON.parse(line);
    assert.ok(Array.isArray(answer));
    return answer.map(String);
  });
}
/** Its verdict on each of Pi's records. */
export const verdicts = (records: Array<string>) =>
  lines("check_frames", records);
