// Writing one summary, by hand or from a draft of the model.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { pairSource } from "./browser.ts";
import { quoted } from "./impact.ts";
import type { Pair } from "./inventory.ts";
import { readView, validModelSummary, validSummary } from "./projection.ts";
import { draft } from "./summary-draft.ts";
import type { Account } from "./summary-draft.ts";

type Author = "model" | undefined;
type Summary = { text: string; author: Author };
// Written but not saved, by entry, while the Studio is open.
export type Kept = Map<string, Summary>;
// What the user chose, as the text command writes it.
export type Written = string | { args: string; author: "model" };
function keep(kept: Kept, id: string, text: string, author: Author) {
  if (text.trim()) {
    kept.set(id, { text, author });
  } else {
    kept.delete(id);
  }
}
const problem = (author: Author) =>
  author
    ? "Not saved. Use one line of 1–500 characters without control, format or line separator characters."
    : "Not saved. Use one line of 1–500 characters without control characters.";

export async function summarize(
  ctx: ExtensionContext,
  pair: Pair,
  source: string,
  valid: () => boolean,
  agent: boolean,
  name: string,
  saved: Summary | undefined,
  propose: (text: string) => Promise<string | undefined>,
  account: Account,
  kept: Kept,
): Promise<Written | undefined> {
  const { id } = pair;
  const fresh = () => {
    if (!valid()) {
      return false;
    }
    const live = readView(ctx.sessionManager);
    return (
      !live.active.has(id) &&
      live.pairs.get(id)?.digest === pair.digest &&
      pairSource(live, pair) === source
    );
  };
  const title = `Summary of ${quoted(name)} · up to 500 characters · Enter reviews`;
  const mine = agent ? undefined : (kept.get(id) ?? saved);
  const typed = agent
    ? await draft(ctx, source, fresh, propose, account, title)
    : await ctx.ui.editor(title, mine?.text ?? "");
  if (typed === undefined) {
    return;
  }
  // A pasted line often ends with a break.
  const text = typed.trim();
  // Whoever wrote it first stays its author.
  const author = agent ? "model" : mine?.author;
  keep(kept, id, text, author);
  if (!(author ? validModelSummary(text) : validSummary(text))) {
    ctx.ui.notify(problem(author), "warning");
    return;
  }
  const args = `summarize ${id} ${text}`;
  return author ? { args, author } : args;
}
