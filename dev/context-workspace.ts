// Development only. An operator-approved, disposable copy of Bash output the
// model can already see. The edited file is input, never authority: identities,
// eligibility and approval come from the live branch and the proposal path.
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Pair } from "../src/context/inventory.ts";
import { pendingWork } from "../src/context/pending.ts";
import type { Helper } from "../src/context/pictx.ts";
import type { Workspace } from "../src/bash.ts";
import { readView, validModelSummary } from "../src/context/projection.ts";
import { uniqueCall } from "../src/context/receipt.ts";
import { evidence } from "../src/context/simple.ts";
import { field } from "../src/values.ts";

const limits = { slots: 12, bytes: 128 * 1024, file: 1024 * 1024 };
type View = ReturnType<typeof readView>;
type Slot = Pair & { output: string };
type Lease = { session: string; leaf: string; dir: string; slots: Array<Slot> };

function reply(text: string, isError = true) {
  return {
    content: [{ type: "text" as const, text }],
    details: undefined,
    isError,
  };
}
// Unedited originals still in the working view. Excluded, summarized, manual,
// current-turn and helper results never reach the file.
function available(view: View) {
  const outputs = new Map(
    view.rows.flatMap(({ id, message }) => {
      const part =
        message.role === "toolResult" ? message.content[0] : undefined;
      return part?.type === "text" ? [[id, part.text] as const] : [];
    }),
  );
  return evidence(view).flatMap((pair) => {
    const output = outputs.get(pair.result);
    return view.active.has(pair.id) || output === undefined
      ? []
      : [{ ...pair, output }];
  });
}
function select(all: Array<Slot>) {
  let bytes = 0;
  return all
    .toSorted((a, b) => b.bytes - a.bytes)
    .filter((slot) => {
      const fits = bytes + slot.bytes <= limits.bytes;
      bytes += fits ? slot.bytes : 0;
      return fits;
    })
    .slice(0, limits.slots);
}
const row = ({ id, description, output }: Slot) => ({
  id,
  description,
  output,
  summary: null,
});
const document = (slots: Array<Slot>) => ({
  note: "Set summary to one line of up to 500 characters. Leave everything else unchanged.",
  slots: slots.map(row),
});
const file = (dir: string) => join(dir, "working.json");
const apply = "pictx apply";

function read(path: string) {
  const dir = lstatSync(path);
  if (
    !dir.isDirectory() ||
    dir.uid !== process.getuid?.() ||
    (dir.mode & 0o077) !== 0
  ) {
    throw Error("Unsafe workspace");
  }
  const fd = openSync(
    file(path),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    if (
      !stat.isFile() ||
      stat.uid !== dir.uid ||
      stat.nlink !== 1 ||
      stat.size > limits.file
    ) {
      throw Error("Unsafe working file");
    }
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
// Positions select the original slots; every exported field must come back
// unchanged. One bad row rejects the whole file.
function edits(lease: Lease, text: string) {
  const data: unknown = JSON.parse(text);
  const rows = field(data, "slots");
  if (!Array.isArray(rows) || rows.length !== lease.slots.length) {
    throw Error("Changed slots");
  }
  const summaries = rows.map((value: unknown) => field(value, "summary"));
  const expected = document(lease.slots);
  const restored = {
    ...expected,
    slots: expected.slots.map((slot, i) => ({
      ...slot,
      summary: summaries[i],
    })),
  };
  if (!isDeepStrictEqual(data, restored)) {
    throw Error("Changed originals");
  }
  return lease.slots.flatMap((slot, i) => {
    const text = summaries[i];
    if (text === null) {
      return [];
    }
    if (!validModelSummary(text)) {
      throw Error("Invalid summary");
    }
    return [{ slot, text }];
  });
}
// Reuse the ordinary proposal grammar, so a file can do nothing that a typed
// summarize or tidy could not. The parser rechecks live eligibility.
function request(view: View, lease: Lease) {
  const live = new Map(available(view).map((slot) => [slot.id, slot.digest]));
  const changes = edits(lease, read(lease.dir));
  if (!changes.every(({ slot }) => live.get(slot.id) === slot.digest)) {
    throw Error("Stale originals");
  }
  const [first] = changes;
  if (!first) {
    throw Error("No summaries");
  }
  const command =
    changes.length === 1
      ? `pictx summarize ${first.slot.id} ${first.text}`
      : `pictx tidy ${JSON.stringify(changes.map(({ slot, text }) => [slot.id, text]))}`;
  if (command.length > 4096) {
    throw Error("Too much summary text");
  }
  return command;
}
function prompt({ slots, total }: Snapshot) {
  return [
    `Copy ${slots.length} of ${total} earlier Bash outputs to a private temporary file?`,
    "Untrusted descriptions:",
    ...slots.map(
      (s) => `${s.id} (${s.bytes} B) ${JSON.stringify(s.description)}`,
    ),
    "The model can already see these. Local commands will be able to read them until apply or the end of this run.",
    "This does not approve any edit. Type yes to confirm.",
  ].join("\n");
}

type Gate = (ctx: ExtensionContext) => boolean;
type Work = ReturnType<typeof pendingWork<Lease>>;
type Snapshot = {
  session: string;
  leaf: string;
  slots: Array<Slot>;
  total: number;
};
function snapshot(ctx: ExtensionContext): Snapshot | undefined {
  const manager = ctx.sessionManager;
  const session = manager.getSessionId(),
    leaf = manager.getLeafId();
  if (!session || !leaf) {
    return undefined;
  }
  const all = available(readView(manager));
  return { session, leaf, slots: select(all), total: all.length };
}
// Export needs its own approval. It neither uses nor grants recall or edits.
async function approve(
  work: Work,
  allowed: Gate,
  ctx: ExtensionContext,
  before: Snapshot,
  signal?: AbortSignal,
) {
  const fresh = work.freshness();
  const answer = await ctx.ui.input(prompt(before), "yes", {
    signal: ctx.signal,
    timeout: 60_000,
  });
  if (
    !fresh() ||
    !allowed(ctx) ||
    signal?.aborted ||
    !isDeepStrictEqual(snapshot(ctx), before)
  ) {
    return "Export expired. Nothing written.";
  }
  if (answer !== "yes") {
    work.decline();
    return "Export not approved. Nothing written. Do not retry automatically.";
  }
  return undefined;
}
function exporter(
  work: Work,
  allowed: Gate,
  open: (slots: Array<Slot>) => string,
): Helper {
  return async (command, call, ctx, signal) => {
    // The open file can hold summaries. Only apply or a lifecycle event ends it.
    if (work.pending()) {
      return reply(
        "An export is already open. Finish it first: run pictx apply alone. Nothing changed.",
      );
    }
    work.expire();
    if (work.declined()) {
      return reply("Export declined this run. Do not retry automatically.");
    }
    const before = snapshot(ctx);
    if (
      !before ||
      signal?.aborted ||
      !uniqueCall(readView(ctx.sessionManager), {
        leaf: before.leaf,
        call,
        command,
      })
    ) {
      return reply("Export unavailable.");
    }
    const { session, leaf, slots, total } = before;
    if (!slots.length) {
      return reply("No eligible unedited originals to export.");
    }
    const refusal = await approve(work, allowed, ctx, before, signal);
    if (refusal) {
      return reply(refusal);
    }
    const dir = open(slots);
    work.store({ session, leaf, dir, slots });
    return reply(
      `${file(dir)}: ${slots.length} of ${total} originals. Set .slots[].summary with a local command, then run pictx apply alone. No edit made yet.`,
      false,
    );
  };
}

export function contextWorkspace(pi: ExtensionAPI, allowed: Gate): Workspace {
  let current: string | undefined;
  function clear() {
    if (current) {
      rmSync(current, { recursive: true, force: true });
    }
    current = undefined;
  }
  function open(slots: Array<Slot>) {
    current = mkdtempSync(join(tmpdir(), "pi-hand-context-"));
    const text = JSON.stringify(document(slots));
    writeFileSync(file(current), text, { flag: "wx", mode: 0o600 });
    return current;
  }
  const work = pendingWork<Lease>(pi, clear);
  const offer = exporter(work, allowed, open);
  // One attempt per export, valid or not. An empty command is never a proposal.
  function compile(command: string, ctx: ExtensionContext) {
    if (command !== apply) {
      return command;
    }
    const lease = work.take();
    const manager = ctx.sessionManager;
    try {
      return lease &&
        allowed(ctx) &&
        manager.getSessionId() === lease.session &&
        manager.getBranch().some((e) => e.id === lease.leaf)
        ? request(readView(manager), lease)
        : "";
    } catch {
      return "";
    } finally {
      clear();
    }
  }
  function route(next: Helper, propose: Helper): Helper {
    return async (command, call, ctx, signal) => {
      const own = command === "pictx export" || command === apply;
      if (!own || !allowed(ctx)) {
        return next(command, call, ctx, signal);
      }
      try {
        const run = command === apply ? propose : offer;
        return await run(command, call, ctx, signal);
      } catch {
        work.expire();
        return reply("Context workspace unavailable. No edit made.");
      }
    };
  }
  return { compile, route, declined: work.declined, pending: work.pending };
}
