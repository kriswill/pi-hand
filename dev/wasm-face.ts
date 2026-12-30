// The client module: what it hears, and what it has to say after each call.
import { load } from "./wasm-module.ts";

// As in blood/wasm/client/face.blood.
export const heard = {
  keys: 1,
  output: 2,
  ended: 3,
  size: 4,
  tick: 5,
  done: 6,
  drawn: 7,
  resumed: 8,
};
export const said = {
  screen: 1,
  pi: 2,
  ask: 3,
  draw: 4,
  start: 5,
  trust: 6,
  fault: 7,
  leaving: 8,
  modes: 9,
};
type Message = { kind: number; body: Uint8Array };

function split(all: Uint8Array) {
  const view = new DataView(all.buffer, all.byteOffset, all.byteLength);
  const messages: Array<Message> = [];
  for (let at = 0; at < all.length;) {
    const length = view.getUint32(at + 1, true);
    messages.push({
      kind: view.getUint8(at),
      body: all.subarray(at + 5, at + 5 + length),
    });
    at += 5 + length;
  }
  return messages;
}
const now = () => process.hrtime.bigint();
const none = new Uint8Array();

export function face(file: string, config: string) {
  const blood = load(file);
  const given = new TextEncoder().encode(config);
  const id = blood.lend(given, (at) =>
    blood.long("client_open", now(), at, given.length),
  );
  if (!id) {
    const why = blood.lend(given, (at) =>
      blood.room(1024, (to) =>
        blood.copy(
          to,
          blood.number("client_refusal", at, given.length, to, 1024),
        ),
      ),
    );
    throw Error(new TextDecoder().decode(why));
  }
  /** `wait`: call again after so many milliseconds, if nothing happens before. */
  return function tell(kind: number, input: Uint8Array = none) {
    const length = blood.lend(input, (at) =>
      blood.number("client_send", id, now(), kind, at, input.length),
    );
    return blood.room(length, (at) => {
      const due = blood.long("client_take", id, at, length);
      return {
        wait: due ? Math.max(Number(due - now()) / 1e6, 0) : undefined,
        messages: split(blood.copy(at, length)),
      };
    });
  };
}
