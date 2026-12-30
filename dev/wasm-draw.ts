// A thread for pictures and formulas: some take long, and nobody should wait to type.
import { parentPort, workerData } from "node:worker_threads";
import { load } from "./wasm-module.ts";
import type { Blood } from "./wasm-module.ts";

let blood: Blood | undefined;
function draw(request: Uint8Array) {
  const module = (blood ??= load(String(workerData)));
  return module.lend(request, (at) => {
    const ask = (room: number) =>
      module.room(room, (to) => {
        const length = module.number(
          "pictures_draw",
          at,
          request.length,
          to,
          room,
        );
        return { length, bytes: module.copy(to, Math.min(length, room)) };
      });
    const first = ask(262_144);
    return first.length <= 262_144 ? first.bytes : ask(first.length).bytes;
  });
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
