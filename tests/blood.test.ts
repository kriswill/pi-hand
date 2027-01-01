import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { drawing, fingerprint, modules } from "../scripts/blood-build.ts";
import { BloodError, bridge, loader } from "../tui/blood.ts";

const root = resolve(import.meta.dir, "..");
const wordmark = new Uint8Array(12);
const activity = (label: string) =>
  Uint8Array.from([0, 0, 0, 0, ...new Uint8Array(8), ...Buffer.from(label)]);
const text = (reply: Uint8Array) =>
  Bun.stripANSI(new TextDecoder().decode(reply));

test("copies bytes in and out, growing the reply and memory", () => {
  const call = bridge(loader());
  for (const length of [0, 1, 500, 100_000]) {
    const label = "héllo…".repeat(length);
    expect(text(call("hand_activity", activity(label)))).toBe(`● ${label}`);
  }
  expect(text(call("hand_wordmark", wordmark, 0))).toBe("π   pi-hand");
});
test("frees both buffers after each call", () => {
  const instance = loader()();
  const call = bridge(() => instance);
  const input = activity("a".repeat(10_000));
  call("hand_activity", input, 1_000_000);
  const settled = instance.bytes().byteLength;
  for (let i = 0; i < 200; i++) {
    call("hand_activity", input, 1_000_000);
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
            name === "hand_wordmark"
              ? instance.call(name, 0, 5, 0, 0)
              : instance.call(name, ...args),
        }
      : instance;
  });
  let failure: unknown;
  try {
    call("hand_wordmark", wordmark);
  } catch (error) {
    failure = error;
  }
  expect(failure).toBeInstanceOf(BloodError);
  expect(String(failure)).toMatch(/hand_wordmark trapped \(kind [1-9]/);
  expect(text(call("hand_wordmark", wordmark))).toBe("π   pi-hand");
  expect(instances).toBe(2);
});
test("names a missing export", () => {
  expect(() => bridge(loader())("hand_nothing", wordmark)).toThrow(
    "hand.wasm has no hand_nothing",
  );
});
test("the modules can reach nothing outside their memory", async () => {
  for (const name of [...drawing.files, ...modules.files]) {
    const file = Bun.file(join(root, name));
    const module = new WebAssembly.Module(await file.arrayBuffer());
    expect(WebAssembly.Module.imports(module)).toEqual([]);
  }
});
test("the modules were built from these sources by the pinned compiler", () => {
  // Stale? Run `bun run blood:build` in `devenv shell`.
  for (const built of [drawing, modules]) {
    const stamp = readFileSync(join(root, built.stamp), "utf8");
    expect(fingerprint(built)).toBe(stamp);
  }
});
test("a failed allocation is an error, and the next call works", () => {
  const call = bridge(loader());
  expect(() => call("hand_wordmark", wordmark, 3_000_000_000)).toThrow(
    "out of memory",
  );
  expect(text(call("hand_wordmark", wordmark))).toBe("π   pi-hand");
});
test("a fault without a Blood record keeps the runtime's message", () => {
  const instance = loader()();
  const call = bridge(() => ({
    ...instance,
    call(name, ...args) {
      if (name === "hand_wordmark") {
        throw new WebAssembly.RuntimeError("out of bounds");
      }
      return instance.call(name, ...args);
    },
  }));
  expect(() => call("hand_wordmark", wordmark)).toThrow(
    "hand_wordmark trapped: RuntimeError: out of bounds",
  );
});
