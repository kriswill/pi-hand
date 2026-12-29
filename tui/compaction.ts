import type {
  JsonAgentSessionEvent,
  RpcResponse,
} from "@earendil-works/pi-coding-agent";
import type { Client, Reply } from "./client.ts";
import { exclusive } from "./interruption.ts";

type End = Extract<JsonAgentSessionEvent, { type: "compaction_end" }>;
type Result = Reply<"compact">["data"];

const count = (value?: number) => value?.toLocaleString("en-US");
// One line, whoever asked for the compaction. The numbers are Pi's own.
function summary({ tokensBefore, estimatedTokensAfter }: Partial<Result>) {
  const before = count(tokensBefore);
  const after = count(estimatedTokensAfter);
  return [
    "Context compacted",
    ...(before ? [`${before} tokens before`] : []),
    ...(after ? [`about ${after} after (Pi’s estimate)`] : []),
  ].join(" · ");
}
export function outcome({ result, aborted, errorMessage }: End) {
  if (errorMessage) {
    return { text: errorMessage, error: true };
  }
  if (aborted) {
    return { text: "Compaction cancelled" };
  }
  return { text: result ? summary(result) : "Compaction ended" };
}

// The one /compact that Pi has not answered. Pi first aborts any run, so it may
// only go out while nothing else is going on. Its reply releases the slot. The
// event before that has the same outcome, and `Run` has shown it.
export class Compaction {
  private request?: {
    id: string;
    started?: boolean;
    reported?: "done" | "error";
    cancelled?: boolean;
  };
  // False if nothing was sent. The caller then keeps the text.
  start(client: Client, guidance: string, reloading: boolean) {
    const { api, chat, run, session, ui } = client;
    const reason = blocker(client, reloading);
    if (reason) {
      chat.note(`Before compacting: ${reason}.`, true);
      return false;
    }
    const id = api.send({
      type: "compact",
      ...(guidance ? { customInstructions: guidance } : null),
    });
    if (!id) {
      chat.note("Not sent: the connection to Pi was closing.", true);
      return false;
    }
    this.request = { id };
    run.compact(true);
    client.status("working");
    client.clock(!session.closing);
    ui.scrollToBottom();
    return true;
  }
  observe({ api }: Client, e: JsonAgentSessionEvent) {
    const { request } = this;
    if (!request || !("reason" in e) || e.reason !== "manual") {
      return;
    }
    if (e.type === "compaction_start") {
      request.started = true;
      if (request.cancelled) {
        api.send({ type: "abort" });
      }
    } else if (e.type === "compaction_end") {
      request.reported = e.errorMessage ? "error" : "done";
    }
  }
  receive({ chat, run, status }: Client, e: RpcResponse) {
    if (e.command !== "compact") {
      return false;
    }
    const { request } = this;
    if (request && request.id === e.id) {
      this.request = undefined;
      run.compact(false);
      if (!request.reported) {
        chat.note(e.success ? summary(e.data) : e.error, !e.success);
      }
      status(request.reported ?? (e.success ? "done" : "error"));
    }
    return true;
  }
  // Pi drops an abort that it reads before the compaction exists, so that one
  // waits for the start.
  abort({ api }: Client) {
    const { request } = this;
    if (request) {
      request.cancelled = true;
    }
    if (!request || request.started) {
      api.send({ type: "abort" });
    }
  }
}

function blocker(client: Client, reloading: boolean) {
  const { run, session } = client;
  if (reloading) {
    return "wait for reload";
  }
  // Pi has a prompt, or is about to say what it did with one. An extension's run
  // shows only in Pi's state until it starts.
  const preparing =
    run.starting || session.queue?.handoff.moving || session.state?.isStreaming;
  return exclusive(client) ?? (preparing ? "wait for run" : undefined);
}
