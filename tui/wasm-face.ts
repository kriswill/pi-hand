// The client module: what it hears, and what it has to say after each call.
import { join } from "node:path";
import { objectJSON } from "../src/values.ts";
import type { JsonObject } from "../src/values.ts";
import { load } from "./wasm-module.ts";
import type { Blood } from "./wasm-module.ts";
import { resume, shortFor } from "./wasm-scan.ts";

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
  parent: 9,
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
  stop: 10,
  parent: 11,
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

const encoder = new TextEncoder();
const modules = {
  client: (folder: string) => load(join(folder, "client.wasm")),
  sessions: (folder: string) => load(join(folder, "sessions.wasm")),
};
/** What one call makes of JSON. */
function ask(blood: Blood, name: string, request: string) {
  const given = encoder.encode(request);
  return blood.lend(given, (at) =>
    blood.told((to, room) => blood.number(name, at, given.length, to, room)),
  );
}

export type Resumed = { path: string; id: string };
/** Reads the options, and finds the session that `--resume` names. */
export function options(folder: string, config: string) {
  const found = objectJSON(
    ask(modules.client(folder), "client_options", config),
  );
  if (found.why) {
    throw Error(String(found.why));
  }
  const sessions = String(found.folder);
  const short = String(found.short);
  return {
    sessions,
    resumed: short
      ? resume(modules.sessions(folder), sessions, short)
      : undefined,
  };
}
/** The command that opens a session again, or nothing if a shell could misread it. */
export function again(
  folder: string,
  sessions: string,
  session: { file: string; id: string },
  launch: JsonObject,
) {
  const key = shortFor(modules.sessions(folder), sessions, session);
  return ask(
    modules.client(folder),
    "client_again",
    JSON.stringify({ ...launch, key, file: session.file }),
  );
}
/** One client. */
export function face(folder: string, config: string) {
  const blood = modules.client(folder);
  const given = encoder.encode(config);
  const id = blood.lend(given, (at) =>
    blood.long("client_open", now(), at, given.length),
  );
  if (!id) {
    throw Error("The client did not start.");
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
