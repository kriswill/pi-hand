import { inspectorHost } from "./inspector.ts";
import { draftProgress, inspectorTitle } from "../src/context/inspector.ts";
import { reviewPrefix, response } from "../src/context/batch.ts";
import type {
  RpcExtensionUIRequest,
  RpcExtensionUIResponse,
} from "@earendil-works/pi-coding-agent";
import {
  Container,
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
  pending: Question | undefined,
  token: string | undefined,
) {
  return (
    token &&
    pending?.method === "select" &&
    pending.title === draftProgress &&
    pending.options[0] === token
  );
}
export function dialogs(
  ui: TUI,
  send: (reply: RpcExtensionUIResponse) => void,
  restore: () => void,
) {
  const content = new Container();
  const host = inspectorHost(ui, cancel);
  let pending: Question | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const { panel, readable, reset } = dialogPanel(ui, content, () => !!pending);
  function close() {
    host.clear();
    clearTimeout(timer);
    pending = undefined;
    reset();
    content.clear();
    restore();
  }
  function cancel() {
    if (!pending) {
      return;
    }
    send({ type: "extension_ui_response", id: pending.id, cancelled: true });
    close();
  }
  function ask(q: Question) {
    // Never redirect keystrokes between overlapping dialogs.
    if (pending) {
      send({ type: "extension_ui_response", id: q.id, cancelled: true });
      return;
    }
    pending = q;
    if ("timeout" in q && q.timeout !== undefined) {
      timer = setTimeout(close, q.timeout);
    }
    focusQuestion(
      host,
      ui,
      content,
      q,
      () => pending === q && readable(),
      send,
      close,
    );
  }
  return {
    panel,
    ask,
    finishDraft(token: string | undefined) {
      if (matchesProgress(pending, token)) {
        close();
      }
    },
    cancel,
    escape: host.escape,
    readable,
    get active() {
      return !!pending;
    },
  };
}

function focusQuestion(
  host: ReturnType<typeof inspectorHost>,
  ui: TUI,
  content: Container,
  q: Question,
  ready: () => boolean,
  send: (reply: RpcExtensionUIResponse) => void,
  close: () => void,
) {
  if (q.method === "select" && q.title === draftProgress) {
    const progress = new Text("Drafting summary… Esc to cancel", 1, 0);
    content.addChild(progress);
    ui.setFocus(progress);
    return;
  }
  if (q.method === "select" && q.title === inspectorTitle) {
    const choose = (value: string) => {
      if (ready()) {
        send({ type: "extension_ui_response", id: q.id, value });
        close();
      }
    };
    const picker = host.select(q.options, choose);
    if (!picker) {
      send({ type: "extension_ui_response", id: q.id, cancelled: true });
      close();
      return;
    }
    content.addChild(picker);
    ui.setFocus(picker);
    return;
  }
  const input = questionInput(ui, content, q);
  input.onSubmit = (value) => {
    if (ready() && answer(q, value, send)) {
      close();
    }
  };
  content.addChild(input);
  ui.setFocus(input);
}

function dialogPanel(ui: TUI, content: Container, active: () => boolean) {
  // The dialog is the only fixed-height child while active. Never let the
  // stack clip off the top of a question while retaining the input below it.
  let shown: { width: number; height: number } | undefined;
  const readable = () =>
    shown?.width === ui.terminal.columns && shown?.height === ui.terminal.rows;
  const panel: Component = {
    handleMouse(event) {
      return readable() ? content.handleMouse(event) : undefined;
    },
    invalidate() {
      shown = undefined;
      content.invalidate();
    },
    render(width) {
      shown = undefined;
      if (!active()) {
        return [];
      }
      const height = ui.terminal.rows;
      const rows = width >= 8 ? content.render(width) : [];
      if (
        rows.length &&
        rows.length <= height &&
        rows.every((row) => visibleWidth(row) <= width)
      ) {
        shown = { width, height };
        return rows;
      }
      return [
        "Resize to see the full prompt. Esc cancels.",
        "Input blocked until the full prompt fits.",
      ]
        .slice(0, height)
        .map((line) => paint("accent", truncateToWidth(line, width)));
    },
  };
  return {
    panel,
    readable,
    reset: () => {
      shown = undefined;
    },
  };
}
function questionInput(ui: TUI, content: Container, q: Question) {
  const detail =
    q.method === "confirm"
      ? `${q.message}\nType yes to confirm; Esc cancels.`
      : q.method === "select"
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
  const input = makeDialogEditor(ui, () =>
    q.method === "select" ? "Enter a number" : hint || "Esc to cancel",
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
  } else if (q.method === "confirm") {
    send({ ...base, confirmed: value === "yes" });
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
