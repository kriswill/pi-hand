// Pictures from pictures.wasm. Its thread starts with the first one.
import { Worker } from "node:worker_threads";
import { beside } from "./platform.ts";
import type { Made, Order } from "./wasm-draw.ts";

export type Gallery = ReturnType<typeof gallery>;
export function gallery(file: string) {
  let artist: Worker | undefined;
  let last = 0;
  let closed = false;
  const waiting = new Map<number, (bytes: Uint8Array) => void>();
  function take({ id, bytes }: Made) {
    waiting.get(id)?.(bytes);
    waiting.delete(id);
  }
  /** What it had to do is not done then. The next picture gets another thread. */
  function gone() {
    artist = undefined;
    for (const id of Array.from(waiting.keys())) {
      take({ id, bytes: new Uint8Array() });
    }
  }
  function open() {
    const worker = new Worker(beside("wasm-draw"), {
      workerData: file,
    });
    return worker.on("message", take).on("error", gone);
  }
  return {
    /** Answers nothing if there is no such picture. */
    make(what: Order["what"], request: Uint8Array) {
      // A new thread would keep the program from ending.
      if (closed) {
        return Promise.resolve(new Uint8Array());
      }
      const { promise, resolve } = Promise.withResolvers<Uint8Array>();
      const id = ++last;
      waiting.set(id, resolve);
      artist ??= open();
      artist.postMessage({ id, what, request } satisfies Order);
      return promise;
    },
    close() {
      closed = true;
      return artist?.terminate();
    },
  };
}
