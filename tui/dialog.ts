import { historyPage } from "./history-dialog.ts";
import { busyQuestion, questionTitle } from "../src/question.ts";
import { questionPanel } from "./feedback.ts";
import { Confirmation } from "./confirmation.ts";
import type { Backdrop } from "./confirmation.ts";
import { inspectorHost } from "./inspector.ts";
import {
  contextClosed,
  draftProgress,
  historyClosed,
  historyFailed,
  inspectorTitle,
} from "../src/context/inspector.ts";
import { reviewPrefix, response } from "../src/context/batch.ts";
import type {
  RpcExtensionUIRequest,
  RpcExtensionUIResponse,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
  stripTerminalSequences,
  Text,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { Component, TUI } from "@earendil-works/pi-tui";
import { clean, lines, paint } from "./view.ts";
import { makeDialogEditor } from "./input.ts";

type Question = Extract<
  RpcExtensionUIRequest,
  { method: "select" | "input" | "confirm" | "editor" }
>;

function matchesProgress(
  title: string,
  pending: Question | undefined,
  token: string | undefined,
) {
  return (
    token &&
    pending?.method === "select" &&
    pending.title === title &&
    pending.options[0] === token
  );
}
function collision(q: Question): RpcExtensionUIResponse {
  const base = { type: "extension_ui_response" as const, id: q.id };
  return q.method === "select" && q.title === questionTitle
    ? { ...base, value: busyQuestion }
    : { ...base, cancelled: true };
}
type Extras = {
  footer?: (width: number) => string;
  // Shown with an open question while its keys are not what they seem.
  note?: () => string | undefined;
  // A line in the chat, for what closes without an answer.
  tell?: (text: string) => void;
};
const noExtras: Required<Extras> = {
  footer: () => "",
  note: () => undefined,
  tell: () => {},
};
const limit = (q: Question, close: () => void) =>
  "timeout" in q && q.timeout !== undefined
    ? setTimeout(close, q.timeout)
    : undefined;
export function dialogs(
  ui: TUI,
  send: (reply: RpcExtensionUIResponse) => void,
  restore: () => void,
  given: Extras = {},
) {
  const extras = { ...noExtras, ...given };
  const content = new Container();
  const host = inspectorHost(ui, cancel);
  let pending: Question | undefined;
  let backdrop: Backdrop | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const view = dialogPanel(ui, content, () => pending, extras.note);
  function close() {
    host.clear();
    clearTimeout(timer);
    pending = undefined;
    view.reset();
    content.clear();
    restore();
  }
  function cancel() {
    if (pending) {
      send({ type: "extension_ui_response", id: pending.id, cancelled: true });
      close();
      host.listed = false;
    }
  }
  function ask(q: Question) {
    // Never redirect keystrokes between overlapping dialogs.
    if (pending) {
      return send(collision(q));
    }
    pending = q;
    timer = limit(q, close);
    const previous = backdrop;
    backdrop = undefined;
    const ready = () => pending === q && view.readable();
    const capture = () => {
      backdrop = view.capture();
      host.listed = true;
    };
    const base = { host, ui, content, ready, send, close, view };
    focusQuestion({ ...base, ...extras, cancel, previous, capture }, q);
  }
  return {
    panel: view.panel,
    ask,
    finishDraft: (token: string | undefined, title = draftProgress) =>
      matchesProgress(title, pending, token) && close(),
    cancel,
    escape: host.escape,
    discardHistory: () => finish(host),
    // The list or a page of a session that was left shows nothing any more, and
    // takes no answer. Returns what to tell the user.
    leaveContext: () => leave(pending, host, cancel),
    readable: view.readable,
    get active() {
      return !!pending;
    },
  };
}

// The command behind the Studio has ended: no later question comes from it.
function finish(host: ReturnType<typeof inspectorHost>) {
  host.listed = false;
  return host.discard();
}
const isHistory = (q: Question) =>
  q.method === "select" && q.title === inspectorTitle && historyPage(q.options);
function leave(
  q: Question | undefined,
  host: ReturnType<typeof inspectorHost>,
  cancel: () => void,
) {
  const page = q?.method === "select" && q.title === inspectorTitle;
  if (!q || !(page || host.listed)) {
    return host.discard() ? historyClosed : undefined;
  }
  cancel();
  return isHistory(q) ? historyClosed : contextClosed;
}
interface DialogContext {
  tell: (text: string) => void;
  view: Pick<ReturnType<typeof dialogPanel>, "sized">;
  note: () => string | undefined;
  footer: (width: number) => string;
  cancel: () => void;
  host: ReturnType<typeof inspectorHost>;
  ui: TUI;
  content: Container;
  ready: () => boolean;
  send: (reply: RpcExtensionUIResponse) => void;
  close: () => void;
  previous: Backdrop | undefined;
  capture: () => void;
}
function focusFeedback(
  { ui, content, ready, send, close, footer, cancel }: DialogContext,
  q: Extract<Question, { method: "select" }>,
) {
  try {
    const panel = questionPanel(
      ui,
      q.options[1] ?? "",
      (value) => {
        if (ready() && value !== undefined) {
          send({ type: "extension_ui_response", id: q.id, value });
          close();
        }
      },
      footer,
    );
    content.addChild(panel);
    ui.setFocus(panel);
  } catch {
    cancel();
  }
}
function focusConfirmation(
  { ui, content, ready, send, close, previous, note, view }: DialogContext,
  q: Extract<Question, { method: "confirm" }>,
) {
  const modal = new Confirmation(
    ui,
    q.title,
    q.message,
    (confirmed) => {
      if (ready()) {
        send({ type: "extension_ui_response", id: q.id, confirmed });
        close();
      }
    },
    previous,
    note,
  );
  content.addChild(modal);
  view.sized((width) => modal.needs(width));
  return ui.setFocus(modal);
}
function focusInspector(
  { host, ui, content, ready, send, close, capture, tell }: DialogContext,
  q: Extract<Question, { method: "select" }>,
) {
  const choose = (value: string) => {
    if (ready()) {
      if (!historyPage(q.options) || !value.match(/^(?:back|preview):/)) {
        capture();
      }
      send({ type: "extension_ui_response", id: q.id, value });
      close();
    }
  };
  const picker = host.select(q.options, choose, ready);
  if (!picker) {
    if (isHistory(q)) {
      tell(historyFailed);
    }
    send({ type: "extension_ui_response", id: q.id, cancelled: true });
    close();
    return;
  }
  content.addChild(picker);
  ui.setFocus(picker);
}
function focusQuestion(context: DialogContext, q: Question) {
  const { host, ui, content, ready, send, close } = context;
  if (q.method !== "select" || q.title !== inspectorTitle) {
    host.discard();
  }
  if (q.method === "select" && q.title === questionTitle) {
    return focusFeedback(context, q);
  }
  if (q.method === "confirm") {
    return focusConfirmation(context, q);
  }
  if (q.method === "select" && q.title === draftProgress) {
    const progress = new Text("Drafting summary… Esc to cancel", 1, 0);
    content.addChild(progress);
    ui.setFocus(progress);
    return;
  }
  if (q.method === "select" && q.title === inspectorTitle) {
    return focusInspector(context, q);
  }
  const input = questionInput(ui, content, q, context.note);
  input.onSubmit = (value) => {
    if (ready() && answer(q, value, send)) {
      close();
    }
  };
  content.addChild(input);
  ui.setFocus(input);
}

type Frame = { width: number; height: number; rows: ReadonlyArray<string> };
// Preserve the inspector chrome, not private search text, preview data,
// terminal graphics or controls. The backdrop never handles input.
function inspectorBackdrop({
  width,
  height,
  rows,
}: Frame): Backdrop | undefined {
  if (rows.length !== height) {
    return;
  }
  return {
    width,
    rows: rows.map((row, i) => {
      if (i < 2) {
        return stripTerminalSequences(row);
      }
      if (i === height - 1) {
        return "╰" + "─".repeat(width - 2) + "╯";
      }
      return "│" + " ".repeat(width - 2) + "│";
    }),
  };
}
// Add a note without hiding any of the question: on a spare row, or in place of
// a last row that is only blank or a border.
function annotate(
  rows: ReadonlyArray<string>,
  height: number,
  note: string | undefined,
  width: number,
  question: Question,
): ReadonlyArray<string> {
  if (!note || !rows.length || question.method === "confirm") {
    return rows;
  }
  const line = paint("accent", truncateToWidth(` ${note}`, width));
  const last = stripTerminalSequences(rows.at(-1) ?? "");
  const kept = /[^\s─╰╯]/u.test(last) ? rows : rows.slice(0, -1);
  return kept.length < height ? [...kept, line] : rows;
}
type Size = { columns: number; rows: number };
const unreadable = (
  note: string | undefined,
  width: number,
  { columns, rows }: Size,
) => {
  const size = `${columns}×${rows}`;
  if (width < 8) {
    return ["Resize", size];
  }
  const esc = note ?? "Esc cancels";
  const blocked = "Input blocked. Resize to review.";
  const line = `${esc} · Needs ${size}`;
  return visibleWidth(line) <= width
    ? [line, blocked]
    : visibleWidth(size) + 6 <= width
      ? [`Needs ${size}`, esc, blocked]
      : [esc, size, blocked];
};
const fits = (rows: ReadonlyArray<string>, width: number, height: number) =>
  rows.length > 0 &&
  rows.length <= height &&
  rows.every((row) => visibleWidth(row) <= width);
function dialogPanel(
  ui: TUI,
  content: Container,
  active: () => Question | undefined,
  note: () => string | undefined,
) {
  // Never clip off the top of a question while retaining its controls.
  let shown: Frame | undefined;
  // What the whole question takes, if it can be laid out in more than one way.
  let needs: ((width: number) => Size) | undefined;
  const readable = () =>
    shown?.width === ui.terminal.columns && shown?.height === ui.terminal.rows;
  const panel: Component = {
    handleMouse(event) {
      // Container re-renders at the event width. Reject stale geometry first.
      if (
        !readable() ||
        event.width !== shown?.width ||
        event.height !== shown.rows.length
      ) {
        return;
      }
      return content.handleMouse(event);
    },
    invalidate() {
      shown = undefined;
      content.invalidate();
    },
    render(width) {
      shown = undefined;
      const question = active();
      if (!question) {
        return [];
      }
      const height = ui.terminal.rows;
      const text = note();
      const drawn = width >= 8 ? content.render(width) : [];
      const rows = annotate(drawn, height, text, width, question);
      if (fits(rows, width, height)) {
        shown = { width, height, rows };
        return rows;
      }
      return unreadable(
        text,
        width,
        needs?.(width) ?? { columns: width, rows: rows.length },
      )
        .slice(0, height)
        .map((line) => paint("accent", truncateToWidth(line, width)));
    },
  };
  return {
    panel,
    readable,
    capture: () => shown && inspectorBackdrop(shown),
    sized: (size: typeof needs) => {
      needs = size;
    },
    reset: () => {
      shown = needs = undefined;
    },
  };
}
function questionInput(
  ui: TUI,
  content: Container,
  q: Question,
  note: DialogContext["note"],
) {
  const detail =
    q.method === "select"
      ? q.options.map((v, i) => `${i + 1}. ${v}`).join("\n")
      : "";
  const title = new Text(clean(`${q.title}\n${detail}`), 1, 0);
  content.addChild(
    lines((width) => title.render(width).map((row) => paint("accent", row))),
  );
  const hint =
    q.method === "input" &&
    q.placeholder &&
    q.placeholder.trim().toLowerCase() !== "yes" &&
    !q.placeholder.startsWith(reviewPrefix)
      ? "Hint: " + clean(q.placeholder).replaceAll(/\s+/g, " ")
      : undefined;
  const input = makeDialogEditor(
    ui,
    () =>
      q.method === "select"
        ? "Enter a number"
        : hint || (note() ? "" : "Esc to cancel"),
    false,
  );
  if (q.method === "editor") {
    input.setText(q.prefill ?? "");
  }
  return input;
}
function answer(
  q: Question,
  value: string,
  send: (reply: RpcExtensionUIResponse) => void,
) {
  const base = { type: "extension_ui_response" as const, id: q.id };
  if (q.method === "input" && q.placeholder?.startsWith(reviewPrefix)) {
    if (value !== "yes" || clean(q.title) !== q.title) {
      send({ ...base, cancelled: true });
    } else {
      send({ ...base, value: response(q.placeholder, q.title) });
    }
  } else if (q.method === "select") {
    const option = q.options[Number(value) - 1];
    if (option === undefined) {
      return false;
    }
    send({ ...base, value: option });
  } else {
    send({ ...base, value });
  }
  return true;
}
