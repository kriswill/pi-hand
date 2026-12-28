import { expect, test } from "bun:test";
import { BloodError, bridge, loader } from "../tui/blood.ts";

const bytes = (length: number) =>
  Uint8Array.from({ length }, (_, i) => (i * 31) % 256);

test("copies bytes in and out, growing the reply and memory", () => {
  const call = bridge(loader());
  for (const length of [0, 1, 4096, 4097, 3_000_000]) {
    expect(call("hand_echo", bytes(length))).toEqual(bytes(length));
  }
  expect(call("hand_echo", bytes(5), 0)).toEqual(bytes(5));
});
test("frees both buffers after each call", () => {
  const instance = loader()();
  const call = bridge(() => instance);
  call("hand_echo", bytes(100_000));
  const settled = instance.bytes().byteLength;
  for (let i = 0; i < 1000; i++) {
    call("hand_echo", bytes(100_000), 100_000);
  }
  expect(instance.bytes().byteLength).toBe(settled);
});
test("reports a Blood trap and starts again with a new instance", () => {
  let instances = 0;
  const create = loader();
  const call = bridge(() => {
    const instance = create();
    // Blood refuses a null pointer with a length: a real trap in the real module.
    return ++instances === 1
      ? {
          ...instance,
          call: (name, ...args) =>
            name === "hand_echo"
              ? instance.call(name, 0, 5, 0, 0)
              : instance.call(name, ...args),
        }
      : instance;
  });
  let failure: unknown;
  try {
    call("hand_echo", bytes(1));
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(BloodError);
  expect(String(failure)).toMatch(/hand_echo trapped \(kind [1-9]/);
  expect(call("hand_echo", bytes(3))).toEqual(bytes(3));
  expect(instances).toBe(2);
});
test("names a missing export", () => {
  expect(() => bridge(loader())("hand_nothing", bytes(1))).toThrow(
    "hand.wasm has no hand_nothing",
  );
});
test("the module can reach nothing outside its memory", async () => {
  const file = Bun.file(new URL("../tui/hand.wasm", import.meta.url));
  const module = new WebAssembly.Module(await file.arrayBuffer());
  expect(WebAssembly.Module.imports(module)).toEqual([]);
});
