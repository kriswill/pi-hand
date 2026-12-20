// Real Pi RPC, disposable session and a loopback-only provider.
import { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { reminder } from "../src/context/strategy.ts";
import { configure, fixture, pi, requests, server } from "./fixture.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-context-")));
const agent = join(home, "agent");
const cwd = join(home, "project");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const session = join(home, "test.jsonl");
const probe = join(home, "probe.ts");
type Input = {
  text: string;
  image?: boolean;
  during?: boolean;
  queue?: "steer" | "followUp";
};
const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
async function client(
  path: string,
  test: (
    prompt: (text: string | Input, confirm?: boolean) => Promise<string>,
  ) => Promise<void>,
  guarded = false,
  extra: Array<string> = [],
) {
  const events: Array<Event> = [];
  const rpc = connect(
    {
      bin: pi!,
      cwd,
      env,
      args: [
        "--no-extensions",
        "--no-mcp",
        "--provider",
        "localtest",
        "--model",
        "fixture",
        "--session",
        path,
        "-e",
        probe,
        ...(guarded ? ["--hand-pictx"] : []),
        "--hand-telemetry",
        ...extra,
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  async function prompt(input: string | Input, confirm = false) {
    const { text, image, queue, during } =
      typeof input === "string" ? { text: input } : input;
    const id =
      text === "/compact"
        ? rpc.send({ type: "compact" })
        : rpc.send({
            type: "prompt",
            message: text,
            images: image
              ? [{ type: "image", mimeType: "image/png", data: png }]
              : undefined,
          });
    const limit = Date.now() + 8000;
    const notes: Array<string> = [];
    let acknowledged = false,
      done = false;
    while (Date.now() < limit) {
      const e = events.shift();
      if (!e) {
        await Bun.sleep(10);
        continue;
      }
      if (
        queue &&
        e.type === (during ? "compaction_start" : "tool_execution_start")
      ) {
        if (during) {
          await Bun.sleep(90);
        }
        rpc.send({
          type: "prompt",
          message: "QUEUED_" + queue,
          streamingBehavior: queue,
        });
      }
      if (e.type === "response" && !e.success) {
        throw new Error(e.error);
      }
      if (
        e.type === "message_end" &&
        e.message.role === "assistant" &&
        e.message.stopReason === "error"
      ) {
        notes.push("model error");
      }
      if (e.type === "extension_error") {
        throw new Error(e.error);
      }
      if (e.type === "extension_ui_request") {
        if (e.method === "notify") {
          notes.push(e.message);
        }
        if (e.method === "confirm") {
          rpc.send({
            type: "extension_ui_response",
            id: e.id,
            confirmed: confirm,
          });
        }
      }
      if (e.type === "compaction_end") {
        notes.push(
          `compacted ${e.reason} retry=${e.willRetry} ok=${!!e.result}`,
        );
      }
      if (e.type === "agent_settled") {
        done = true;
      }
      if (e.type === "response" && e.id === id) {
        // Failed RPC responses throw above, including manual compaction.
        if (e.command === "compact") {
          assert.ok(e.data.summary.includes("SUMMARY_FIXTURE"));
          return notes.join("\n");
        }
        assert.equal(e.command, "prompt");
        acknowledged = true;
        if (text.startsWith("/")) {
          assert.equal(e.data.disposition, "handled");
          done = true;
        }
      }
      if (done && acknowledged) {
        return notes.join("\n");
      }
    }
    throw new Error(`Timed out: ${text.slice(0, 40)}`);
  }
  try {
    await test(prompt);
  } finally {
    rpc.close();
    await running;
  }
}

try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(cwd, "AGENTS.md"), "PROJECT_MARK");
  await writeFile(
    probe,
    `import { isDeepStrictEqual } from 'node:util';
    export default function (pi) {
      pi.on('session_before_compact', (event, ctx) => {
        if (event.reason === 'overflow' && ctx.sessionManager.getBranch().some(e =>
          e.type === 'message' && JSON.stringify(e.message).includes('CANCEL_ME'))) return { cancel: true };
      });
      pi.on('context', ({ messages }, ctx) => {
        const visible = ctx.sessionManager.buildSessionProjection().messages.filter(m => m.role !== 'system');
        ctx.ui.notify('mapping ' + messages.length + '/' + visible.length + ' ' + isDeepStrictEqual(messages,visible));
      });
    }`,
  );
  fixture.bashCall = {
    command: "echo run >> counter; printf '%s%s' RESULT_ MARK",
    description: "Show sample result",
  };
  const cmd = "/hand context";
  let id = "";
  const wire = () => requests.at(-1)!.messages;
  const raw = () => readFile(session, "utf8");
  await client(session, async (prompt) => {
    assert.match(
      await prompt("FIRST_MARK"),
      /mapping 1\/1 true\nmapping 3\/3 true/,
    );
    assert.match(await prompt(cmd), /0 eligible/);
    assert.match(
      await prompt("SECOND_MARK " + "older ".repeat(200)),
      /mapping 5\/5 true/,
    );
    const list = await prompt(cmd);
    id = list.match(/(\w+) {2}assistant {2}Bash pair/)![1]!;
    assert.ok(!list.includes("RESULT_MARK"));
    assert.match(await prompt(`${cmd} inspect ${id}`), /output bytes/);
    assert.match(await prompt(`${cmd} exclude bad`, true), /Protected/);
    const before = await raw();
    assert.match(await prompt(`${cmd} exclude ${id}`), /cancelled/);
    assert.equal(await raw(), before);
    assert.match(await prompt(`${cmd} exclude ${id}`, true), /saved: exclude/);
    assert.equal(requests.length, 3);
    assert.match(await prompt("THIRD_MARK"), /mapping 5\/7 false/);
    assert.deepEqual(
      wire().map((m) => m.role),
      ["system", "user", "assistant", "user", "assistant", "user"],
    );
    const body = JSON.stringify(wire());
    for (const mark of [
      "PROJECT_MARK",
      "FIRST_MARK",
      "SECOND_MARK",
      "THIRD_MARK",
    ]) {
      assert.ok(body.includes(mark));
    }
    assert.doesNotMatch(body, /RESULT_MARK|pi-hand:context|tool_calls/);
    assert.ok((await raw()).startsWith(before));
  });
  const open = () => SessionManager.open(session, home, cwd);
  const branch = open().getBranch();
  const edit = branch.find(
    (e) => e.type === "custom" && e.customType === "pi-hand:context",
  )!;
  const sibling = open().createBranchedSession(edit.parentId!)!;
  const inherited = open().createBranchedSession(edit.id)!;
  await client(sibling, async (prompt) => {
    assert.match(await prompt("SIBLING"), /true/);
    assert.ok(
      wire().some(
        (m) => m.role === "tool" && m.content.includes("RESULT_MARK"),
      ),
    );
  });
  await client(inherited, async (prompt) => {
    assert.match(await prompt("INHERITED"), /false/);
    assert.ok(!wire().some((m) => m.role === "tool"));
  });
  await client(session, async (prompt) => {
    assert.match(await prompt("RESUME_MARK"), /mapping 7\/9 false/);
    fixture.failOnce = 400;
    const count = requests.length;
    await prompt("REJECTED_REQUEST");
    assert.equal(
      requests.length,
      count + 1,
      "a rejected projection must not cause a hidden replay",
    );
    assert.match(await prompt(`${cmd} restore ${id}`, true), /saved: restore/);
    await prompt("RECOVERY_MARK");
    assert.ok(wire().some((m) => m.role === "tool"));
    assert.match(await prompt(`${cmd} exclude ${id}`, true), /saved: exclude/);
    assert.match(
      await prompt(`${cmd} summarize ${id} SAMPLE_SUMMARY`, true),
      /saved: summary/,
    );
    await prompt("SUMMARY_MARK");
    assert.equal(
      wire().find((m) => m.role === "tool")?.content,
      "[Manual summary of Bash output] SAMPLE_SUMMARY",
    );
    assert.match(await prompt(`${cmd} undo`, true), /saved: exclude/);
    await prompt("UNDO_MARK");
    assert.ok(!wire().some((m) => m.role === "tool"));
    assert.match(await prompt(`${cmd} restore ${id}`, true), /saved: restore/);
    assert.match(await prompt("RESTORE_MARK"), /true/);
    assert.deepEqual(
      wire().slice(0, requests[2]!.messages.length),
      requests[2]!.messages,
    );
    assert.match(await prompt(`${cmd} exclude ${id}`, true), /saved: exclude/);
  });
  const first = branch.find(
    (e) => e.type === "message" && e.message.role === "user",
  )!;
  open().appendCompaction("CHECKPOINT_MARK", first.id, 100);
  await client(session, async (prompt) => {
    assert.match(await prompt(cmd), /0 edits/);
    assert.match(await prompt("AFTER_CHECKPOINT"), /true/);
    assert.match(JSON.stringify(wire()), /CHECKPOINT_MARK/);
    assert.ok(wire().some((m) => m.role === "tool"));
  });
  open().appendCustomEntry("pi-hand:context", { v: 99, id, action: "exclude" });
  await client(session, async (prompt) => {
    assert.match(await prompt("INVALID_MARK"), /invalid or stale/);
    assert.ok(wire().some((m) => m.role === "tool"));
    assert.match(await prompt(`${cmd} reset`, true), /reset to Pi projection/);
    assert.match(await prompt(`${cmd} verify`), /0 active/);
  });
  await configure(agent, false, 4096, true);
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, reserveTokens: 512, keepRecentTokens: 64 },
    }),
  );
  fixture.usage = true;
  fixture.reply = "NORMAL_REPLY";
  fixture.summaryReply = "SUMMARY_FIXTURE";
  const userTexts = (messages: (typeof requests)[number]["messages"]) =>
    messages
      .filter((m) => m.role === "user")
      .map(({ content }) =>
        Array.isArray(content)
          ? content.map((part) => part.text).join("")
          : content,
      );
  assert.ok(!fixture.bashCall.command.includes("RESULT_MARK"));
  for (const [reason, modified, words] of [
    ["threshold", true, 100],
    ["overflow", true, 100],
    ["overflow", false, 100],
    ["overflow", true, 5],
  ] as const) {
    const path = open().createBranchedSession(
      modified ? edit.id : edit.parentId!,
    )!;
    await client(path, async (prompt) => {
      const start = requests.length;
      if (reason === "threshold") {
        fixture.nextInput = 3900;
      } else {
        fixture.failOnce = "overflow";
      }
      const latest = "LATEST_MARK " + "word ".repeat(words) + "END_MARK";
      const notes = await prompt(latest);
      const overflow = reason === "overflow";
      assert.ok(
        notes.includes(`compacted ${reason} retry=${overflow} ok=true`),
        notes,
      );
      assert.equal(notes.split("compacted ").length, 2);
      const batch = requests.slice(start);
      const primary = batch.filter((r) =>
        r.messages.some(
          (m) =>
            m.role === "system" &&
            JSON.stringify(m.content).includes("PROJECT_MARK"),
        ),
      );
      assert.equal(
        primary.length,
        overflow ? 2 : 1,
        "only overflow retries the primary request",
      );
      const firstRequest = JSON.stringify(primary[0]!.messages);
      assert.equal(userTexts(primary[0]!.messages).at(-1), latest);
      assert.equal(firstRequest.includes("RESULT_MARK"), !modified);
      const summaries = batch
        .filter((r) => !primary.includes(r))
        .flatMap((r) => userTexts(r.messages));
      // Native compaction is not a redaction boundary: it reads the original result.
      assert.ok(summaries.some((s) => s.includes("RESULT_MARK")));
      if (overflow) {
        const retry = userTexts(primary[1]!.messages);
        assert.ok(retry.some((s) => s.includes("SUMMARY_FIXTURE")));
        if (words === 5) {
          assert.equal(retry.at(-1), latest);
        } else {
          assert.ok(summaries.some((s) => s.includes(latest)));
          assert.equal(retry.length, 1);
          assert.ok(!retry[0]!.includes("LATEST_MARK"));
        }
      }
      assert.match(await prompt(`${cmd} verify`), /0 active/);
      assert.match(await prompt("AFTER_AUTO"), /true/);
      const receipt = (overflow ? primary[1]!.messages : wire()).at(
        -1,
      )!.content;
      assert.match(receipt, /compactions 1 .*last review none/);
      assert.ok(
        receipt.includes(`context compacted: automatic ${reason};`),
        receipt,
      );
      assert.match(
        receipt,
        /before ~\d+\/4096 .*saved projection after ~\d+\/4096 .*summary retained/,
      );
      assert.equal(
        JSON.stringify(requests.slice(start)).split("context compacted:")
          .length,
        2,
      );
      assert.ok(!(await readFile(path, "utf8")).includes("context compacted:"));
      const next = JSON.stringify(wire());
      for (const mark of ["PROJECT_MARK", "SUMMARY_FIXTURE", "AFTER_AUTO"]) {
        assert.ok(next.includes(mark));
      }
      if (!overflow || words === 5) {
        assert.ok(userTexts(wire()).includes(latest));
      }
      console.log(
        `Auto ${reason}: edited=${modified}, latest=${words} words, primary requests=${primary.length}`,
      );
    });
  }
  const manual = open().createBranchedSession(edit.id)!;
  await client(manual, async (prompt) => {
    await prompt("BEFORE_MANUAL");
    await prompt("/compact");
    await prompt("AFTER_MANUAL");
    assert.match(wire().at(-1)!.content, /context compacted: manual; before ~/);
    await prompt("MANUAL_RECEIPT_CONSUMED");
    assert.doesNotMatch(JSON.stringify(wire()), /context compacted:/);
  });
  await configure(agent, false, 4096);
  const user = (text: string) => ({
    role: "user",
    content: [{ type: "text", text }],
  });
  const realUsers = (r: (typeof requests)[number]) =>
    r.messages.filter(
      (m) =>
        m.role === "user" &&
        !JSON.stringify(m.content).includes("SUMMARY_FIXTURE"),
    );
  const primarySince = (start: number) =>
    requests
      .slice(start)
      .filter((r) =>
        r.messages.some(
          (m) =>
            m.role === "system" &&
            JSON.stringify(m.content).includes("PROJECT_MARK"),
        ),
      );
  for (const [reason, modified, words, image] of [
    ["threshold", true, 100, false],
    ["overflow", true, 100, false],
    ["overflow", false, 100, true],
    ["overflow", true, 5, false],
  ] as const) {
    const path = open().createBranchedSession(
      modified ? edit.id : edit.parentId!,
    )!;
    const start = requests.length;
    await client(
      path,
      async (prompt) => {
        if (reason === "threshold") {
          fixture.nextInput = 3900;
        } else {
          fixture.failOnce = "overflow";
        }
        const notes = await prompt({
          text: "GUARDED " + "word ".repeat(words) + "END",
          image,
        });
        assert.doesNotMatch(notes, /Context stopped/);
        const primary = primarySince(start);
        assert.ok(
          notes.includes(
            `compacted ${reason} retry=${reason === "overflow"} ok=true`,
          ),
        );
        assert.equal(primary.length, reason === "overflow" ? 2 : 1);
        const original = realUsers(primary[0]!);
        assert.equal(original.length, 3);
        if (image) {
          assert.ok(JSON.stringify(original).includes(png));
        }
        if (reason === "overflow") {
          assert.deepEqual(realUsers(primary[1]!), original);
        }
        await prompt("NEXT_GUARDED");
        assert.deepEqual(realUsers(requests.at(-1)!), [
          ...original,
          user("NEXT_GUARDED"),
        ]);
      },
      true,
    );
    await client(
      path,
      async (prompt) => {
        await prompt("RESUME_GUARDED");
        assert.deepEqual(realUsers(requests.at(-1)!), [
          ...realUsers(requests[start]!),
          user("NEXT_GUARDED"),
          user("RESUME_GUARDED"),
        ]);
        if (image) {
          fixture.failOnce = "overflow";
          const index = requests.length;
          const notes = await prompt("ANOTHER " + "x".repeat(450));
          assert.match(notes, /compacted overflow retry=true ok=true/);
          const calls = primarySince(index);
          assert.equal(calls.length, 2);
          assert.deepEqual(realUsers(calls[1]!), realUsers(calls[0]!));
        }
      },
      true,
    );
  }
  await client(
    open().createBranchedSession(edit.id)!,
    async (prompt) => {
      const start = requests.length;
      const notes = await prompt("TOO_LARGE " + "word ".repeat(6000));
      assert.match(notes, /Context stopped/);
      assert.equal(requests.length, start);
    },
    true,
  );
  for (const queue of ["steer", "followUp"] as const) {
    const path = open().createBranchedSession(edit.id)!;
    await client(
      path,
      async (prompt) => {
        fixture.bashCall = {
          command: `echo ${queue} >> queued; sleep 0.4`,
          description: "Wait for input",
        };
        fixture.repeat = requests.length + 1;
        const index = requests.length;
        await prompt({ text: "WORK_MARK", queue });
        const prior = realUsers(requests.at(-1)!);
        assert.deepEqual(userTexts(prior).slice(-2), [
          "WORK_MARK",
          "QUEUED_" + queue,
        ]);
        fixture.failOnce = "overflow";
        const notes = await prompt("NEXT_" + queue + "x".repeat(500));
        assert.match(notes, /compacted overflow retry=true ok=true/);
        const primary = primarySince(index);
        assert.deepEqual(
          realUsers(primary.at(-1)!),
          realUsers(primary.at(-2)!),
        );
        assert.deepEqual(realUsers(primary.at(-1)!).slice(0, -1), prior);
      },
      true,
    );
  }
  fixture.summaryDelay = 450;
  for (const queue of ["steer", "followUp"] as const) {
    await client(
      open().createBranchedSession(edit.id)!,
      async (prompt) => {
        const index = requests.length;
        fixture.failOnce = "overflow";
        const notes = await prompt({
          text: "DURING_" + "x".repeat(400),
          during: true,
          queue,
        });
        const primary = primarySince(index);
        assert.match(notes, /compacted overflow retry=true ok=true/);
        assert.equal(primary.length, queue === "steer" ? 2 : 3);
        if (queue === "followUp") {
          assert.deepEqual(realUsers(primary[1]!), realUsers(primary[0]!));
        }
        const original = realUsers(primary[0]!);
        const expected = [...original, user("QUEUED_" + queue)];
        assert.deepEqual(realUsers(primary.at(-1)!), expected);
        await prompt("after queue");
        assert.deepEqual(realUsers(requests.at(-1)!), [
          ...expected,
          user("after queue"),
        ]);
      },
      true,
    );
  }
  fixture.summaryDelay = undefined;
  await client(
    open().createBranchedSession(edit.id)!,
    async (prompt) => {
      const index = requests.length;
      fixture.overflows = 2;
      const notes = await prompt("TWICE_" + "x".repeat(450));
      const primary = primarySince(index);
      assert.equal(primary.length, 2);
      assert.deepEqual(realUsers(primary[1]!), realUsers(primary[0]!));
      assert.equal(notes.match(/model error/g)?.length, 2);
    },
    true,
  );
  // A corrupt pre-checkpoint intent must block even when another extension
  // has appended an entry and the branch ends at the native checkpoint.
  const broken = open().createBranchedSession(edit.id)!;
  const brokenManager = SessionManager.open(broken, home, cwd);
  brokenManager.appendCustomEntry("pi-hand:rollover", {
    v: 1,
    ids: [first.id],
    digest: "bad",
  });
  brokenManager.appendCustomEntry("other-extension", {});
  const checkpoint = brokenManager.appendCompaction("BROKEN", edit.id, 100);
  const fork = brokenManager.createBranchedSession(checkpoint)!;
  for (const path of [broken, fork, broken]) {
    await client(
      path,
      async (prompt) => {
        const count = requests.length;
        assert.match(await prompt("MUST_STOP"), /Context stopped/);
        assert.equal(requests.length, count);
      },
      true,
    );
  }
  const cancelled = open().createBranchedSession(edit.id)!;
  await client(
    cancelled,
    async (prompt) => {
      fixture.failOnce = "overflow";
      assert.match(
        await prompt("CANCEL_ME " + "word ".repeat(90)),
        /compacted overflow retry=false ok=false/,
      );
    },
    true,
  );
  const cancelledManager = SessionManager.open(cancelled, home, cwd);
  const records = cancelledManager
    .getBranch()
    .flatMap((e) => (e.type === "custom" ? [e.customType] : []));
  assert.deepEqual(records.slice(-2), [
    "pi-hand:rollover",
    "pi-hand:rollover-cancelled",
  ]);
  cancelledManager.appendCompaction(
    "SUMMARY_FIXTURE",
    cancelledManager.getLeafId(),
    100,
  );
  await client(
    cancelled,
    async (prompt) => {
      await prompt("MANUAL_BASE");
      assert.deepEqual(realUsers(requests.at(-1)!), [user("MANUAL_BASE")]);
    },
    true,
  );
  const growing = open().createBranchedSession(edit.id)!;
  await client(
    growing,
    async (prompt) => {
      for (const turn of ["ONE", "TWO"]) {
        fixture.failOnce = "overflow";
        assert.match(
          await prompt(turn + "a".repeat(3300)),
          /compacted overflow retry=true ok=true/,
        );
      }
      const count = requests.length;
      assert.match(await prompt("THREE" + "b".repeat(6500)), /Context stopped/);
      assert.equal(requests.length, count);
    },
    true,
  );
  await configure(agent, false, 32_768);
  await client(
    growing,
    async (prompt) => {
      await prompt("REVIEW");
      assert.deepEqual(userTexts(realUsers(requests.at(-1)!)).slice(-4), [
        "ONE" + "a".repeat(3300),
        "TWO" + "a".repeat(3300),
        "THREE" + "b".repeat(6500),
        "REVIEW",
      ]);
    },
    true,
  );
  // The same high usage must not recommend an output removed by real overflow recovery.
  const strategyPath = join(home, "pressure.jsonl");
  await client(
    strategyPath,
    async (prompt) => {
      async function step(
        message: string,
        command: string,
        input: number,
        expected: boolean,
      ) {
        fixture.bashCall = { command, description: "Check the build" };
        fixture.repeat = requests.length + 1;
        fixture.nextInput = input;
        await prompt(message);
        const tail = requests.at(-1)!.messages.at(-1)!;
        assert.equal(tail.role, "tool");
        assert.match(tail.content, /pi-hand: context/);
        assert.equal(tail.content.includes(reminder), expected);
      }
      await step("Old build", "printf '%06000d' 0", 100, false);
      await step("High pressure", "printf next", 25_000, true);
      await step("Lower pressure", "printf next", 100, false);
      fixture.failOnce = "overflow";
      const index = requests.length;
      assert.match(
        await prompt("Checkpoint " + "word ".repeat(100)),
        /compacted overflow retry=true ok=true/,
      );
      assert.ok(
        requests
          .slice(index)
          .every((r) => !JSON.stringify(r).includes(reminder)),
      );
      await step("After rollover", "printf next", 25_000, false);
      assert.ok(!JSON.stringify(requests.at(-1)).includes("0".repeat(6000)));
      await step("New build", "printf '%06000d' 1", 100, false);
      await step("New pressure", "printf next", 25_000, true);
      await step("Low again", "printf next", 100, false);
      await step("Budget spent", "printf next", 25_000, false);
    },
    true,
    ["--hand-feedback", "--hand-strategy", "pressure-aware"],
  );
  assert.equal(
    await readFile(join(cwd, "queued"), "utf8"),
    "steer\nfollowUp\n",
  );
  assert.equal(await readFile(join(cwd, "counter"), "utf8"), "run\n");
  console.log(
    "Context: mapping, cancellation, exclude, resume, forks, summary, undo, restore, checkpoint and fallback passed.",
  );
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
