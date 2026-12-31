// What `bun start --wasm` says to its client: a line each, on file 3. The other way they go to
// the error output. See scripts/dev-native.ts and blood/client/dev.blood.
import { Socket } from "node:net";
import { given } from "./wasm-env.ts";

let parent: Socket | undefined;
/** Answers how to stop. The next client in this process can go on listening. */
export function hearParent(heard: (line: Uint8Array) => void) {
  if (!given("DEV")) {
    return () => {};
  }
  let rest = Buffer.alloc(0);
  const take = (chunk: Buffer) => {
    rest = Buffer.concat([rest, chunk]);
    for (let end = rest.indexOf(10); end >= 0; end = rest.indexOf(10)) {
      heard(rest.subarray(0, end));
      rest = rest.subarray(end + 1);
    }
  };
  parent ??= new Socket({ fd: 3, readable: true, writable: false })
    // Without it there is no reload, and all else goes on.
    .on("error", () => {})
    .unref();
  parent.on("data", take);
  return () => void parent?.off("data", take);
}
