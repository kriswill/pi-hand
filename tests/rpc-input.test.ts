import { expect, test } from "bun:test";
import { channelForInput } from "../tui/rpc.ts";

test("rejected RPC writes close once and retain the Pi error for the operator", async () => {
  let ends = 0;
  const channel = channelForInput({
    stdin: {
      write() {
        return Promise.reject(Error("broken pipe"));
      },
      end() {
        ends++;
      },
    },
    exited: Promise.resolve(1),
    kill() {},
  });
  expect(channel.send({ type: "get_state" })).toBe("hand-1");
  await Promise.resolve();
  expect(channel.closing).toBe(true);
  expect(channel.send({ type: "get_state" })).toBeUndefined();
  channel.close();
  expect(ends).toBe(1);
  expect(() => channel.check("Startup error\n")).toThrow(
    "Could not write to Pi. Startup error",
  );
});
