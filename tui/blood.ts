// The bridge to blood/, compiled to hand.wasm. The module imports nothing: it sees
// only the bytes passed in. Pass whole frames, since each call copies both ways.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./layout.ts";

/** One instance of the module: its memory, and its exports called by name. */
export interface Instance {
  bytes(): ArrayBuffer;
  call(name: string, ...args: Array<number>): number;
}
type NumericExport = (...args: Array<number>) => number | undefined;
function isNumericExport(value: unknown): value is NumericExport {
  return typeof value === "function";
}
function isMemory(value: unknown): value is WebAssembly.Memory {
  return (
    Object.prototype.toString.call(value) === "[object WebAssembly.Memory]"
  );
}
export class BloodError extends Error {}

function allocate(instance: Instance, length: number) {
  const at = length ? instance.call("blood_alloc", length, 16) : 0;
  if (length && !at) {
    throw new BloodError("hand.wasm is out of memory");
  }
  return at;
}
// Blood records { kind, expression, function name, name length } as four u32.
function trap(instance: Instance, name: string, cause: unknown) {
  const at = instance.call("__blood_last_trap_ptr");
  const buffer = instance.bytes();
  let where = `: ${String(cause)}`;
  if (at && at + 16 <= buffer.byteLength) {
    const record = new DataView(buffer, at, 16);
    const word = (i: number) => record.getUint32(i * 4, true);
    const [kind, expression, start, length] = [
      word(0),
      word(1),
      word(2),
      word(3),
    ];
    // Without a name, the third word is the function's number. All zero: the
    // fault did not come from a Blood check, so the runtime's message says more.
    const fn =
      length && start + length <= buffer.byteLength
        ? new TextDecoder().decode(new Uint8Array(buffer, start, length))
        : `function ${start}`;
    if (kind || expression || start) {
      where = ` (kind ${kind}, expression ${expression}, ${fn})`;
    }
  }
  return new BloodError(`${name} trapped${where}`, { cause });
}
function exchange(
  instance: Instance,
  name: string,
  input: Uint8Array,
  room: number,
) {
  const source = allocate(instance, input.length);
  const target = allocate(instance, room);
  new Uint8Array(instance.bytes()).set(input, source);
  const length = instance.call(name, source, input.length, target, room);
  const reply =
    length <= room
      ? new Uint8Array(instance.bytes()).slice(target, target + length)
      : undefined;
  if (input.length) {
    instance.call("blood_free", source, input.length);
  }
  if (room) {
    instance.call("blood_free", target, room);
  }
  return { length, reply };
}
/** Calls exports of one module. A trap discards the instance and its memory. */
export function bridge(create: () => Instance) {
  let current: Instance | undefined;
  function attempt(name: string, input: Uint8Array, room: number) {
    const instance = (current ??= create());
    try {
      return exchange(instance, name, input, room);
    } catch (error) {
      current = undefined;
      throw error instanceof Error && error.name === "RuntimeError"
        ? trap(instance, name, error)
        : error;
    }
  }
  return (name: string, input: Uint8Array, room = 4096) => {
    const first = attempt(name, input, room);
    const { reply } = first.reply ? first : attempt(name, input, first.length);
    if (!reply) {
      throw new BloodError(`${name} asked for more room twice`);
    }
    return reply;
  };
}
let shared: ReturnType<typeof bridge> | undefined;
/** Calls the client's own module, loading it on first use. */
export function hand(name: string, input: Uint8Array, room?: number) {
  shared ??= bridge(loader());
  return shared(name, input, room);
}
export function loader(file = join(root, "tui/hand.wasm")) {
  const module = new WebAssembly.Module(readFileSync(file));
  return (): Instance => {
    const { exports } = new WebAssembly.Instance(module, {});
    const memory: unknown = exports.memory;
    if (!isMemory(memory)) {
      throw new BloodError("hand.wasm has no memory");
    }
    function call(name: string, ...args: Array<number>) {
      const run: unknown = exports[name];
      if (!isNumericExport(run)) {
        throw new BloodError(`hand.wasm has no ${name}`);
      }
      const result = run(...args);
      // Blood's u32 arrives as a signed number.
      return typeof result === "number" ? result >>> 0 : 0;
    }
    if ("__wasm_call_ctors" in exports) {
      call("__wasm_call_ctors");
    }
    // Growing memory detaches its buffer, so callers ask for it every time.
    return { call, bytes: () => memory.buffer };
  };
}
