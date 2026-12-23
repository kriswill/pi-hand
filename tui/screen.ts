import { shellFooter } from "./shell-prompt.ts";
import type { Client } from "./client.ts";
import { VStack, truncateToWidth } from "@earendil-works/pi-tui";
import { ConversationViewport, lines, paint, clean } from "./view.ts";
import { activity, wordmark } from "./activity.ts";
import { footerLine } from "../src/presentation.ts";
import { noModel } from "./login.ts";
import { updateLabel } from "./update.ts";
import pkg from "../package.json" with { type: "json" };
import type { Drafts } from "./drafts.ts";
import type { ReloadDraft } from "./reload.ts";

export function header(client: Client) {
  const { config, scripted, chat, run } = client;
  chat.addChild(
    lines((width) =>
      [
        "",
        "  " +
          wordmark(run.busy ? run.elapsed : undefined) +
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
  { terminal, run }: Pick<Client, "terminal" | "run">,
  width: number,
  attached: boolean,
) {
  const rows = [];
  if (terminal.rows >= 10) {
    rows.push(attached ? paint("dim", " ┆") : "");
  }
  rows.push(
    " " + activity(run.activityPhase, run.elapsed, run.turnTokens, width - 1),
  );
  if (terminal.rows >= 14) {
    rows.push("");
  }
  return rows;
}

const holdingHint =
  process.platform === "win32" ? "Backspace edits" : "Ctrl+C clears";

function progress(
  client: Client,
  drafts: Drafts,
  viewport: ConversationViewport,
  heldDraft: () => ReloadDraft | undefined,
) {
  return lines((width) => {
    const { session, run, terminal, edit } = client;
    const rows = [];
    if (!session.ready || drafts.pendingContext) {
      rows.push(session.state ? "Loading session…" : "Starting Pi…");
    }
    const collecting = heldDraft();
    if (collecting?.text) {
      rows.push(`Holding unsent draft during reload · ${holdingHint}`);
    }
    if (drafts.readingClipboard) {
      rows.push("Reading clipboard image… Esc cancels");
    }
    if (run.queued) {
      rows.push(`${run.queued} queued`);
    }
    if (terminal.rows < 14 || width < 26) {
      edit.finish();
    }
    return [
      ...rows.map((s) => truncateToWidth(" " + s, width)),
      ...(run.busy && !viewport.isFollowingEnd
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
function standardFooter(
  { session, run, edit }: Client,
  width: number,
  name: string,
) {
  const hint = run.busy ? "enter queues a message" : "? for shortcuts";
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
function footer(client: Client) {
  const { terminal, session, menu, run, editor, update } = client;
  return lines((width) => {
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
    const notice =
      update.available &&
      !run.busy &&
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
}

export function mountScreen(
  client: Client,
  drafts: Drafts,
  heldDraft: () => ReloadDraft | undefined,
) {
  const { ui, chat, run, editor, dialog } = client;
  const { pictures, paste } = drafts;
  const viewport = new ConversationViewport(chat);
  const outsideDialog = () => !dialog.active && !paste.active;
  chat.liveTail = lines((width) =>
    run.busy && outsideDialog() && viewport.isFollowingEnd
      ? activityRows(client, width, true)
      : [],
  );
  ui.setLayoutRoot(
    new VStack([
      { component: viewport, grow: 1, basis: 0 },
      {
        component: paste.panel,
        visible: () => paste.active && !dialog.active,
        shrink: 0,
      },
      { component: dialog.panel, visible: () => dialog.active, shrink: 0 },
      ...[
        progress(client, drafts, viewport, heldDraft),
        widgetArea(client, false),
        pictures.panel,
        editor,
        widgetArea(client, true),
        footer(client),
      ].map((component) => ({ component, visible: outsideDialog })),
    ]),
  );
  header(client);
}
