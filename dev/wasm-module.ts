// A Blood module, and the calls into it. It imports nothing: bytes go in and come out.
import { readFileSync } from "node:fs";

type Argument = number | bigint;
type Export = (...args: Array<Argument>) => number | bigint | undefined;
const callable = (value: unknown): value is Export =>
  typeof value === "function";
const isMemory = (value: unknown): value is WebAssembly.Memory =>
  Object.prototype.toString.call(value) === "[object WebAssembly.Memory]";

/** One instance. After a trap it must not be called again. */
export function load(file: string) {
  const module = new WebAssembly.Module(readFileSync(file));
  const { exports } = new WebAssembly.Instance(module, {});
  const memory: unknown = exports.memory;
  if (!isMemory(memory)) {
    throw Error(`${file} has no memory`);
  }
  function call(name: string, ...args: Array<Argument>) {
    const run: unknown = exports[name];
    if (!callable(run)) {
      throw Error(`${file} has no ${name}`);
    }
    return run(...args);
  }
  // Blood's unsigned numbers arrive as signed ones.
  const number = (name: string, ...args: Array<Argument>) =>
    Number(call(name, ...args)) >>> 0;
  const long = (name: string, ...args: Array<Argument>) =>
    BigInt.asUintN(64, BigInt(call(name, ...args) ?? 0));
  if ("__wasm_call_ctors" in exports) {
    call("__wasm_call_ctors");
  }
  /** Room in the module for one call. */
  function room<T>(length: number, visit: (at: number) => T) {
    const at = length ? number("blood_alloc", length, 16) : 0;
    if (length && !at) {
      throw Error(`${file} is out of memory`);
    }
    const answer = visit(at);
    if (length) {
      call("blood_free", at, length);
    }
    return answer;
  }
  // Growing memory detaches its buffer, so ask for it every time.
  const lend = <T>(bytes: Uint8Array, visit: (at: number) => T) =>
    room(bytes.length, (at) => {
      new Uint8Array(memory.buffer).set(bytes, at);
      return visit(at);
    });
  const copy = (at: number, length: number) =>
    new Uint8Array(memory.buffer).slice(at, at + length);
  /** What a call writes. One that needs more room than usual is made twice. */
  function written(
    visit: (to: number, room: number) => number,
    usual = 65_536,
  ) {
    const attempt = (size: number) =>
      room(size, (to) => {
        const length = visit(to, size);
        return { length, bytes: copy(to, Math.min(length, size)) };
      });
    const first = attempt(usual);
    return first.length <= usual ? first.bytes : attempt(first.length).bytes;
  }
  const told = (visit: (to: number, room: number) => number) =>
    new TextDecoder().decode(written(visit));
  return { number, long, room, lend, copy, written, told };
}
export type Blood = ReturnType<typeof load>;
