// A thread for pictures and formulas: some take long, and nobody should wait to type.
import { parentPort, workerData } from "node:worker_threads";
import { load } from "./wasm-module.ts";
import type { Blood } from "./wasm-module.ts";

// Most answers fit.
const usual = 4_194_304;
let blood: Blood | undefined;
function draw(request: Uint8Array) {
  const module = (blood ??= load(String(workerData)));
  return module.lend(request, (at) =>
    module.written(
      (to, room) =>
        module.number("pictures_draw", at, request.length, to, room),
      usual,
    ),
  );
}
parentPort?.on("message", (request: Uint8Array) => {
  let answer = new Uint8Array();
  try {
    answer = draw(request);
  } catch {
    // A file that breaks the decoder costs its own picture, not the next one.
    blood = undefined;
  }
  parentPort?.postMessage(answer);
});
