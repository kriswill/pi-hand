import assert from "node:assert/strict";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { required } from "./required.ts";
import { requests, server } from "./fixture.ts";
import {
  home,
  terminal,
  restart,
  waitFor,
  keys,
  flat,
} from "./client-workspace.ts";
try {
  const { checkout, oldProfile, legacy } = await import("./client-profile.ts");
  await import("./client-session.ts");
  const { switched } = await import("./client-edits.ts");
  // If both public copies predate the guard, isolation requires consent.
  await writeFile(checkout, oldProfile);
  const beforeRetry = requests.length;
  for (const answer of ["Enter", "C-c", "C-d", "yes"]) {
    restart(
      '"$CLIENT" --no-session --no-tools --provider localtest --model fixture',
    );
    const conflict = await waitFor("Type yes to retry");
    assert.match(flat(conflict), /legacy\.ts/);
    assert.match(flat(conflict), /checkout\.ts/);
    if (answer !== "yes") {
      keys(answer);
      await waitFor("EXIT=1");
      continue;
    }
    keys("yes", "Enter");
    await terminal.ready();
    keys("/hand", "Enter");
    await waitFor("pi-hand on · tools: none");
    await waitFor("Other extensions disabled");
    keys("C-d");
    await waitFor("EXIT=0");
  }
  assert.equal(requests.length, beforeRetry);
  await rm(checkout);
  await rm(legacy);
  // A mismatched first get_state must stop before the resumed session is usable.
  const resumeKey = required(switched.match(/ --resume ([a-f0-9]{8})\b/))[1];
  await writeFile(
    join(home, "pi"),
    `#!/usr/bin/env bun
for await (const line of console) {
  const c = JSON.parse(line);
  if (c.type === "get_state") console.log(JSON.stringify({type:"response",id:c.id,command:c.type,success:true,data:{sessionId:"wrong-session"}}));
}`,
    { mode: 0o700 },
  );
  restart(`PATH="$HOME:$PATH" "$CLIENT" --resume ${resumeKey}`);
  await waitFor("Resume stopped: Pi opened a different session.");
  await waitFor("EXIT=1");
  console.log(
    "RPC dialogs, resume, edits, abort, queueing and disabled tools passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
