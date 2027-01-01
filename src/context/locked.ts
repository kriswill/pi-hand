// Results that cannot change, for the plain pictx page. Metadata only: the
// reasons are the inventory's own, and no output text is ever shown.
import { purpose } from "../intent.ts";
import { size } from "../values.ts";
import { rowText } from "./browser.ts";
import { inLatest } from "./inventory.ts";
import type { readView } from "./projection.ts";

type View = ReturnType<typeof readView>;
type Locked = {
  id: string;
  bytes: number;
  description: string;
  reason: string;
};
export const large = 4096;

function locked(view: View) {
  const found: Array<Locked> = [];
  let labels = new Map<string, string>();
  for (const row of view.rows) {
    const { id, message: m } = row;
    if (m.role === "assistant") {
      labels = new Map(
        m.content.flatMap((part) =>
          part.type === "toolCall"
            ? [[part.id, purpose(part.arguments?.description)] as const]
            : [],
        ),
      );
    }
    const reason = view.reasons.get(id);
    if (m.role === "toolResult" && reason && /^[\w-]{1,64}$/u.test(id)) {
      const description = labels.get(m.toolCallId) ?? purpose(undefined);
      const bytes = Buffer.byteLength(rowText(row));
      found.push({ id, bytes, description, reason });
    }
  }
  return found;
}
const describe = ({ id, bytes, description, reason }: Locked) =>
  `${id} locked ${size(bytes)} ${JSON.stringify(description)} · ${reason}`;

export function lockedDetail(view: View, id: string) {
  const entry = locked(view).find((e) => e.id === id);
  return entry && `${describe(entry)} (untrusted description)`;
}
export function lockedLines(view: View, edit: boolean, now = false) {
  const all = locked(view).filter((e) => e.bytes >= large);
  const latest = all.filter((e) => e.reason === inLatest);
  const earlier = all
    .filter((e) => e.reason !== inLatest)
    .sort((a, b) => b.bytes - a.bytes);
  const shown = earlier.slice(0, 3);
  const total = latest.reduce((n, e) => n + e.bytes, 0);
  const open = now
    ? " · by ID after the next user message, the newest now with pictx drop or keep"
    : " · eligible ones open after the next user message";
  return [
    ...(shown.length
      ? [
          `Locked, ${size(large)} or more · ${shown.length} of ${earlier.length}, largest first · untrusted descriptions`,
          ...shown.map(describe),
        ]
      : []),
    ...(latest.length
      ? [
          `Latest turn: ${latest.length} large ${latest.length === 1 ? "result" : "results"}, ${size(total)}${edit ? open : ""}`,
        ]
      : []),
  ];
}
