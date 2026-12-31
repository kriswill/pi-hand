// A thread for pictures and formulas: some take long, and nobody should wait to type.
import { parentPort, workerData } from "node:worker_threads";
import { load } from "./wasm-module.ts";
import type { Blood } from "./wasm-module.ts";

/** `pictures_draw` makes one for the terminal, `pictures_file` one to copy. */
export type Order = {
  id: number;
  what: "pictures_draw" | "pictures_file";
  request: Uint8Array;
};
/** Empty if there is no such picture. */
export type Made = { id: number; bytes: Uint8Array };

// Most answers fit.
const usual = 4_194_304;
let blood: Blood | undefined;
function make({ what, request }: Order) {
  const module = (blood ??= load(String(workerData)));
  return module.lend(request, (at) =>
    module.written(
      (to, room) => module.number(what, at, request.length, to, room),
      usual,
    ),
  );
}
parentPort?.on("message", (order: Order) => {
  let bytes = new Uint8Array();
  try {
    bytes = make(order);
  } catch {
    // A file that breaks the decoder costs its own picture, not the next one.
    blood = undefined;
  }
  parentPort?.postMessage({ id: order.id, bytes } satisfies Made);
});
