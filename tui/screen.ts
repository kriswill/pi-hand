import type { QueueControls } from "./queue-controls.ts";
import { shellFooter } from "./shell-prompt.ts";
import type { Client } from "./client.ts";
import { VStack, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Component, TuiMouseEvent } from "@earendil-works/pi-tui";
import { ConversationViewport, lines, paint, clean } from "./view.ts";
import { activity, wordmark } from "./activity.ts";
import { contextMeter, footerLine } from "../src/presentation.ts";
import { noModel } from "./login.ts";
import { updateLabel } from "./update.ts";
import pkg from "../package.json" with { type: "json" };
import type { Drafts } from "./drafts.ts";
import type { ReloadDraft } from "./reload.ts";
import { draftPreview, placement } from "./queue-layout.ts";

export function header(client: Client) {
  const { config, scripted, chat, run } = client;
  chat.addChild(
    lines((width) =>
      [
        "",
        "  " +
          wordmark(run.working ? run.elapsed : undefined) +
          paint("muted", ` v${pkg.version}`) +
          paint(
            "muted",
            scripted
              ? "   ·   local demo"
              : config.devReload
                ? "   ·   Pi RPC · dev reload"
                : "   ·   Pi RPC",
          ),
        `      ${clean(config.cwd)}`,
        "",
      ].map((l) => truncateToWidth(l, width)),
    ),
  );
  if (!scripted && config.args.includes("--no-extensions")) {
    chat.note(
      "Other extensions disabled for this run (--no-extensions).",
      true,
    );
  }
  if (scripted) {
    chat.note(
      "Auto demo · Scripted replies and usage · Real Bash, trace cleanup and compaction · Esc to stop",
    );
  }
}

function widgetArea({ terminal, session }: Client, below: boolean) {
  return lines((width) => {
    const limit = Math.min(6, Math.floor(terminal.rows / 6));
    if (!limit) {
      return [];
    }
    const rows: Array<string> = [];
    for (const widget of session.widgets.values()) {
      if (widget.below !== below) {
        continue;
      }
      for (const row of widget.rows) {
        if (rows.length >= limit) {
          rows[limit - 1] = paint(
            "muted",
            truncateToWidth("  … more widget lines", width),
          );
          return rows;
        }
        rows.push(truncateToWidth("  " + row, width));
      }
    }
    return rows;
  });
}
// Keep the same height when the reader scrolls away from the live tail,
// without drawing a connector to an unrelated historical message.
function activityRows(
  { terminal, run, session }: Pick<Client, "terminal" | "run" | "session">,
  width: number,
  attached: boolean,
) {
  const rows = [];
  if (terminal.rows >= 10) {
    rows.push(attached ? paint("dim", " ┆") : "");
  }
  rows.push(
    " " +
      activity(
        run.activityPhase,
        run.elapsed,
        { ...run.turnTokens, escape: !session.queue?.holdsEscape },
        width - 1,
      ),
  );
  if (terminal.rows >= 14) {
    rows.push("");
  }
  return rows;
}

const holdingHint =
  process.platform === "win32" ? "Backspace edits" : "Ctrl+C clears";

function waiting(client: Client, drafts: Drafts, held: boolean) {
  const { session } = client;
  const rows: Array<string> = [];
  if (!session.ready || drafts.pendingContext) {
    rows.push(loading(client, held));
  } else if (session.commandPending) {
    rows.push("Command pending · Input paused");
  }
  if (session.ready && session.awaitingHistory) {
    rows.push("Earlier messages load when the run ends");
  }
  if (drafts.hasParked && (!session.ready || session.awaitingHistory)) {
    rows.push(
      `Drafts held in memory · ${session.ready ? "/recover parked" : "Recover after sync"}`,
    );
  }
  return rows;
}
function loading({ session, run }: Client, held: boolean) {
  if (session.syncFailed) {
    if (session.commandPending) {
      return run.busy && !held
        ? "Refresh failed · Esc stops run"
        : "Refresh failed · Command pending";
    }
    return "Refresh failed · /sync to retry";
  }
  if (!session.ready && run.busy) {
    return held
      ? "Waiting for session history"
      : "Esc stops run · Waiting for session history";
  }
  if (session.awaitingHistory && !session.firstSync) {
    return "Loading earlier messages…";
  }
  return session.state ? "Loading session…" : "Starting Pi…";
}
// Without a list to open. Otherwise its own count sits above the prompt.
const plainCount = ({ session, run }: Client) =>
  run.queued && !session.queue ? [`${run.queued} queued`] : [];

function progress(
  client: Client,
  drafts: Drafts,
  viewport: ConversationViewport,
  heldDraft: () => ReloadDraft | undefined,
) {
  return lines((width) => {
    const { run, terminal, edit } = client;
    const collecting = heldDraft();
    // Never promise that Escape stops the run while something else takes it.
    const held = !!collecting || !!client.session.queue?.holdsEscape;
    const rows = waiting(client, drafts, held);
    if (collecting?.text) {
      rows.push(`Holding unsent draft during reload · ${holdingHint}`);
    }
    if (drafts.readingClipboard) {
      rows.push("Reading clipboard image… Esc cancels");
    }
    rows.push(...plainCount(client));
    if (terminal.rows < 14 || width < 26) {
      edit.finish();
    }
    return [
      ...rows.map((s) => truncateToWidth(" " + s, width)),
      ...(run.working && !collecting && !viewport.isFollowingEnd
        ? activityRows(client, width, false)
        : []),
      ...edit.render(width),
    ];
  });
}

function footerName(session: Client["session"]) {
  return session.ready && noModel(session.state?.model)
    ? "/login · Connect provider"
    : [session.state?.model?.id ?? "No model", session.state?.thinkingLevel]
        .filter(Boolean)
        .join(" · ");
}
// Work goes on, and Enter would give a prompt back.
export const refuses = ({ session, run }: Pick<Client, "session" | "run">) =>
  run.working && !(session.queue?.takes ?? run.busy);
function standardFooter(
  { session, run, edit }: Client,
  width: number,
  name: string,
) {
  const hint =
    session.queue?.open ||
    !session.ready ||
    session.commandPending ||
    refuses({ session, run })
      ? ""
      : run.working
        ? "enter queues a message"
        : "? for shortcuts";
  return edit.showing()
    ? truncateToWidth(`${name}   ${hint}`, width)
    : footerLine(
        width,
        name,
        session.usage,
        (s) => paint("accent", s),
        hint,
        (s) => paint("dim", s),
      );
}
export function presentationFooter(
  { session }: Pick<Client, "session">,
  width: number,
  hint = "? for shortcuts",
) {
  return (
    "  " +
    paint(
      "muted",
      footerLine(
        Math.max(1, width - 4),
        footerName(session),
        session.usage,
        (s) => paint("accent", s),
        hint,
        (s) => paint("dim", s),
      ),
    )
  );
}
const same = (s: string) => s;
function meterStart({ session, edit }: Client, room: number, covered: boolean) {
  return covered || edit.showing()
    ? undefined
    : 2 + room - visibleWidth(contextMeter(room, session.usage, same, same));
}
function footer(client: Client, openContext: () => void): Component {
  const { terminal, session, menu, run, editor, update } = client;
  // Where the context meter starts in the first row, while it is shown.
  let meter: number | undefined;
  const view = lines((width) => {
    meter = undefined;
    if (menu.active) {
      return menu.render(width);
    }
    const feedback = client.chat.copy?.hint;
    if (session.shell.running) {
      return [
        paint("accent", truncateToWidth("  " + session.shell.hint, width)),
      ];
    }
    const name = footerName(session);
    const shell = editor.shellMode;
    const room = Math.max(1, width - 4);
    const line = shell
      ? shellFooter(room, name, session.usage, shell)
      : feedback
        ? paint("muted", truncateToWidth(feedback, room))
        : paint("muted", standardFooter(client, room, name));
    meter = meterStart(client, room, !!shell || !!feedback);
    const notice =
      update.available &&
      !run.working &&
      session.ready &&
      terminal.rows >= 12 &&
      width >= 14
        ? [paint("accent", "  " + updateLabel(update.available, width - 4))]
        : [];
    return [
      "  " + line,
      ...notice,
      ...Array.from(session.statuses.values(), (text) =>
        truncateToWidth(clean(text).replaceAll(/\s+/g, " "), width),
      ),
    ];
  });
  return {
    ...view,
    handleMouse({ type, button, x, y, width }: TuiMouseEvent) {
      if (type === "click" && button === "left" && menu.click(y)) {
        return { handled: true, render: true };
      }
      const hit = meter !== undefined && y === 0 && x >= meter && x < width - 2;
      if (type !== "click" || button !== "left" || !hit) {
        return undefined;
      }
      openContext();
      return { handled: true };
    },
  };
}

type Slot = { component: Component; shrink?: number; visible?: () => boolean };
// While the waiting list is open it sits directly above a read-only copy of
// the draft. The live prompt is not laid out, so no click can focus it.
function promptArea(
  client: Client,
  pictures: Drafts["pictures"],
  status: Component,
  openContext: () => void,
  queue?: QueueControls,
): Array<Slot> {
  const { editor, terminal } = client;
  const above = widgetArea(client, false),
    below = widgetArea(client, true),
    foot = footer(client, openContext);
  if (!queue) {
    return [status, above, pictures.panel, editor, below, foot].map(
      (component) => ({ component }),
    );
  }
  queue.room = (width) => {
    const size = (...parts: Array<Component>) =>
      parts.reduce((sum, part) => sum + part.render(width).length, 0);
    return placement(
      { width, height: terminal.rows },
      size(pictures.panel, editor),
      { above: size(status), below: size(above, below, foot) },
    );
  };
  const held = draftPreview(
    editor,
    pictures,
    (width) => queue.room(width).slot !== undefined,
  );
  return [
    { component: status },
    { component: queue.badge, shrink: 0 },
    { component: above },
    { component: pictures.panel, visible: () => !queue.open },
    { component: editor, visible: () => !queue.open },
    { component: held, visible: () => queue.open },
    { component: below },
    { component: foot },
  ];
}

export function mountScreen(
  client: Client,
  drafts: Drafts,
  heldDraft: () => ReloadDraft | undefined,
  queue?: QueueControls,
  openContext: () => void = () => {},
) {
  const { ui, chat, run, dialog } = client;
  const { pictures, paste } = drafts;
  const viewport = new ConversationViewport(chat);
  const outsideDialog = () => !dialog.active && !paste.active;
  chat.liveTail = lines((width) =>
    run.working && !heldDraft() && outsideDialog() && viewport.isFollowingEnd
      ? activityRows(client, width, true)
      : [],
  );
  ui.setLayoutRoot(
    new VStack([
      {
        component: viewport,
        visible: () => !client.session.checkingOwner,
        grow: 1,
        basis: 0,
      },
      {
        component: lines(() => []),
        visible: () => client.session.checkingOwner,
        grow: 1,
        basis: 0,
      },
      {
        component: paste.panel,
        visible: () => paste.active && !dialog.active,
        shrink: 0,
      },
      { component: dialog.panel, visible: () => dialog.active, shrink: 0 },
      ...promptArea(
        client,
        pictures,
        progress(client, drafts, viewport, heldDraft),
        openContext,
        queue,
      ).map(({ visible, ...entry }) => ({
        ...entry,
        visible: () => outsideDialog() && (visible?.() ?? true),
      })),
    ]),
  );
  header(client);
}
