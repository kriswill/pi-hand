// Keys of a later version on real Pi: one local warning, and the same request and
// identifier as without them. Run by config-wire.ts.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import type { Files } from "../src/config/source.ts";
import { session } from "./config-rpc.ts";
import { required } from "./required.ts";

const text = `[pictx]
introduction = "Trial text."
later_key = "SENTINEL"
[later_table]
`;
export async function unknownKeys(name: string, path: string, pin: Files) {
  writeFileSync(path, text, { mode: 0o644 });
  await session(pin, async (send) => {
    const first = await send("Check the quay.");
    const next = await send("Continue.");
    const status = await send("/standalone-hand");
    assert.deepEqual(first.notes, [
      `Ignored in ${path}: pictx.later_key, later_table.`,
    ]);
    assert.deepEqual(next.notes, []);
    assert.match(status.notes.join(), /settings ddfe1d7b5cc2/u);
    for (const call of [first, next]) {
      const body = JSON.stringify(required(call.calls[0]));
      assert.match(body, /Working context\\nTrial text\./u);
      assert.doesNotMatch(body, /later_|SENTINEL|Ignored in/u);
    }
  });
  // The launcher reads [client] in these sessions too.
  writeFileSync(path, "[client]\nwasm = true\nwam = true\n");
  for (const extra of [
    "--no-tools",
    "--no-approve",
    "--standalone-hand-read-only",
  ]) {
    await session(
      pin,
      async (send) => {
        const first = await send("Check the quay.");
        const next = await send("Continue.");
        const told = first.notes.filter((n) => !/told here/u.test(n));
        assert.deepEqual(told, [`Ignored in ${path}: client.wam.`], extra);
        assert.equal(first.notes.length, name === "selected" ? 2 : 1);
        assert.deepEqual(next.notes, []);
        assert.doesNotMatch(JSON.stringify(next.calls), /client\.wam/u);
      },
      [extra],
    );
  }
  console.log(`UNKNOWN ${name}: warned once, same request`);
}
