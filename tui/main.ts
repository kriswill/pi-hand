import { shortSession } from "./resume.ts";
import {
  continuation,
  DevHandoff,
  handoffKey,
  handoffMark,
} from "./dev-handoff.ts";
import { liveReload, ReloadDraft, reloadArgs } from "./reload.ts";
import { root, usesBun } from "./layout.ts";
import { doctor, resumeLauncher, updateWarnings } from "./doctor.ts";
import { modelPreference } from "./model-preference.ts";
import {
  opening,
  cleanup,
  repaired,
  followup,
  demoReview,
} from "./showcase.ts";
import {
  noModel,
  discoverProviders,
  setupHint,
  signIn,
  type Provider,
} from "./login.ts";
import { selfUpdate } from "./self-update.ts";
import { updates, updateLabel } from "./update.ts";
import { devLauncher, installed, resumeCommand } from "./platform.ts";
import pkg from "../package.json" with { type: "json" };
import {
  projectSessions,
  revalidate,
  unchanged,
  type Target,
} from "./sessions.ts";
import { Checkpoint } from "./checkpoint.ts";
import { pressureNotice, pressureWatch } from "./pressure.ts";
import { decodeEdit, editLine, editStage } from "./edit-stage.ts";
import { activity, activityClock, wordmark } from "./activity.ts";
import { statusPanel, type Profile } from "./status.ts";
import { join, resolve } from "node:path";
import { existsSync, statSync } from "node:fs";
import {
  CombinedAutocompleteProvider,
  ProcessTerminal,
  TuiAltScreen,
  VStack,
  isKeyRelease,
  isKeyRepeat,
  matchesKey,
  truncateToWidth,
  type ProgramStatus,
} from "@earendil-works/pi-tui";
import {
  initTheme,
  parseArgs,
  type RpcSessionState,
} from "@earendil-works/pi-coding-agent";
import { footerLine } from "../src/presentation.ts";
import {
  Conversation,
  ConversationViewport,
  clean,
  lines,
  paint,
  type Picture,
} from "./view.ts";
import { Attachments, type Attachment } from "./attachments.ts";
import { localImageLinks } from "./artifacts.ts";
import { clipboardImage, pasteChoice, windowsPaste } from "./paste.ts";
import { dialogs } from "./dialog.ts";
import { makeEditor, attachment } from "./input.ts";
import { createInterface } from "node:readline";
import { connect, HandFlagConflict, type Event, type Options } from "./rpc.ts";
import { demo, options, usage } from "./options.ts";
import { Run } from "./run.ts";
import { catalog, CommandMenu, helpPanel, localOnly } from "./commands.ts";

function resume(file: string, config: Options, id: string) {
  const { cwd } = config;
  const session = resolve(cwd, file);
  const npm = installed && existsSync(join(root, "bin/pi-hand.mjs"));
  const key = shortSession(cwd, session, id);
  const mode = devLauncher
    ? "live"
    : npm
      ? "npm"
      : installed
        ? "zip"
        : "source";
  const command = resumeLauncher(mode, cwd, !!key);
  const hint = resumeCommand(
    root,
    session,
    process.platform === "win32",
    npm,
    usesBun,
    key,
    command,
  );
  if (!hint) return;
  try {
    const saved = statSync(session);
    if (!saved.isFile() || !saved.size) return;
  } catch {
    return;
  }
  const flags = [hint];
  if (config.telemetry === false) flags.push("--no-hand-telemetry");
  const experiment = config.args.includes("--hand-pictx");
  for (const [i, arg] of config.args.entries()) {
    if (
      !experiment &&
      arg !== "--hand-read-only" &&
      arg !== "--hand-confirm-edits"
    )
      continue;
    if (!arg.startsWith("--hand-")) continue;
    flags.push(arg);
    // options() limits strategy values to the built-in names.
    if (arg === "--hand-strategy") flags.push(config.args[i + 1]!);
  }
  console.log(flags.join(" "));
}

async function start(
  config: Options,
  scripted: boolean,
  signedIn?: boolean,
  startup?: ReloadDraft,
) {
  const late = new ReloadDraft();
  let login: Provider | undefined;
  let firstSync = true;
  const preference = scripted ? undefined : modelPreference(config.args);
  let savedModel = preference?.read();
  const requestedEffort = savedModel && parseArgs(config.args).thinking;
  let restoring: string | undefined;
  let restoringEffort: string | undefined;
  let effortFailed = false;
  let restoreFailed = false;
  let selection: string | undefined;
  initTheme("dark");
  const terminal = new ProcessTerminal();
  const ui = new TuiAltScreen(terminal, false, undefined, { mouse: true });
  const redraw = () => ui.requestRender();
  const update = updates(pkg.version, scripted, process.env);
  const packaged = installed && existsSync(join(root, "bin/pi-hand.mjs"));
  const clock = activityClock(redraw);
  const edit = editStage(redraw);
  const pressure = pressureWatch();
  const chat = new Conversation(redraw, scripted);
  const run = new Run(chat, config.devReload);
  const editor = makeEditor(
    ui,
    () =>
      run.busy
        ? "Write to the model; it reads this before its next step"
        : "Ask anything · / commands · @ files",
    (): { reason: string; hint?: string } | undefined => {
      if (!reload?.pending) return;
      const reason = reload.pending;
      if (editor.getText()) return { reason, hint: "clear draft" };
      if (rejected.length) return { reason, hint: "recover draft" };
      if (pictures.count) return { reason, hint: "detach images" };
      if (checkpoint?.active) return { reason, hint: "resolve checkpoint" };
      return { reason };
    },
  );
  const menu = new CommandMenu(() => terminal.rows);
  let pickerRequest: string | undefined;
  let justStaged = false;
  editor.onChange = (text) => {
    browsing++;
    justStaged = false;
    pickerRequest = undefined;
    menu.change(text);
  };
  editor.setAutocompleteProvider(
    new CombinedAutocompleteProvider([], config.cwd),
  );
  const paste = pasteChoice(() => terminal);
  let reading: AbortController | undefined;
  const pictures = new Attachments(editor);
  const widgets = new Map<string, { below: boolean; rows: string[] }>();
  const widgetArea = (below: boolean) =>
    lines((width) => {
      const limit = Math.min(6, Math.floor(terminal.rows / 6));
      const rows: string[] = [];
      for (const widget of widgets.values()) {
        if (widget.below !== below) continue;
        for (const row of widget.rows) {
          if (rows.length >= limit) {
            if (limit)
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
  const checkpoint = config.workspace ? new Checkpoint(config.cwd) : undefined;
  let trustedSession: string | undefined;
  const canRecover = () =>
    checkpoint?.allows(trustedSession, state?.sessionId) ?? false;
  const statuses = new Map<string, string>();
  const api = connect(config, receive);
  let browsing = 0;
  let switching: Target | undefined;
  let state: RpcSessionState | undefined;
  let observedSession: string | undefined;
  let usage: number | null = null;
  let ready = false;
  let closing = false;
  let playSample = scripted;
  let review: ReturnType<typeof demoReview> | undefined;
  let handoff: "repair" | "repaired" | "cleanup" | "compacted" | undefined;
  function replay() {
    handoff = "repair";
    ui.scrollToBottom();
    api.send({
      type: "prompt",
      message: opening,
      images: [attachment(join(root, "tests/assets/checks.png"))],
    });
  }
  type Draft = { text: string; pictures?: readonly Attachment[] };
  let submitting: (Draft & { id: string }) | undefined;
  const rejected: Draft[] = [];
  let syncing: string | undefined;
  let outstanding = new Set<string>();
  let changedSession = false;
  let syncFailed = false;
  const profile: Profile = {};
  let skills = 0;
  let statusRequest:
    | { command: "/status" | "/usage"; id?: string; state?: RpcSessionState }
    | undefined;
  const viewport = new ConversationViewport(chat);
  const status = (s: ProgramStatus["state"]) =>
    terminal.setProgramStatus({ app: "pi-hand", state: s });
  const dialog = dialogs(ui, api.send, () => {
    ui.setFocus(editor);
    clock(run.busy && !closing);
    status(run.busy ? "working" : "idle");
    redraw();
  });
  let restarting: RpcSessionState | undefined;
  let restartAt: number | undefined;
  const devHandoff = config.devReload ? new DevHandoff() : undefined;
  let restoredMark: string | undefined;
  let outgoing: string | undefined;
  const trustedDev = (sessionId: string) =>
    trustedSession === JSON.stringify({ id: sessionId, cwd: config.cwd });
  const reload = config.devReload
    ? liveReload(root, {
        idle: () =>
          ready &&
          !closing &&
          !syncing &&
          !syncFailed &&
          !submitting &&
          !switching &&
          !run.busy &&
          !run.queued &&
          !dialog.active &&
          !reading &&
          !paste.active &&
          !pictures.count &&
          !rejected.length &&
          !checkpoint?.active &&
          !editor.getText() &&
          !menu.active &&
          !pickerRequest &&
          !selection,
        current: () => state?.sessionId,
        probe: () => api.send({ type: "get_state" }),
        redraw,
        warn: (text) => {
          devHandoff?.reset();
          chat.note(text, true);
        },
        restart: (snapshot) => {
          if (trustedDev(snapshot.sessionId))
            outgoing = devHandoff?.take(snapshot);
          restartAt = Date.now();
          restarting = snapshot;
          status("working");
          exit();
        },
      })
    : undefined;
  const outsideDialog = () => !dialog.active && !paste.active;
  // Keep the same height when the reader scrolls away from the live tail,
  // without drawing a connector to an unrelated historical message.
  const activityRows = (width: number, attached: boolean) => {
    const rows = [];
    if (terminal.rows >= 10) rows.push(attached ? paint("dim", " ┆") : "");
    rows.push(
      " " +
        activity(run.activityPhase, run.elapsed, run.outputTokens, width - 1),
    );
    if (terminal.rows >= 14) rows.push("");
    return rows;
  };
  chat.liveTail = lines((width) =>
    run.busy && outsideDialog() && viewport.isFollowingEnd
      ? activityRows(width, true)
      : [],
  );
  function heldDraft() {
    if (closing) return restarting ? late : undefined;
    if (firstSync && !syncFailed && !dialog.active) return startup;
  }
  const progress = lines((width) => {
    const rows = [];
    if (!ready) rows.push(state ? "Loading session…" : "Starting Pi…");
    const collecting = heldDraft();
    if (collecting?.text)
      rows.push("Holding unsent draft during reload · Ctrl+C clears");
    if (reading) rows.push("Reading clipboard image… Esc cancels");
    if (run.queued) rows.push(`${run.queued} queued`);
    if (terminal.rows < 14 || width < 26) edit.finish();
    return [
      ...rows.map((s) => truncateToWidth(" " + s, width)),
      ...(run.busy && !viewport.isFollowingEnd
        ? activityRows(width, false)
        : []),
      ...edit.render(width),
    ];
  });
  const footer = lines((width) => {
    if (menu.active) return menu.render(width);
    const name =
      ready && noModel(state?.model)
        ? "/login · Connect provider"
        : [state?.model?.id ?? "No model", state?.thinkingLevel]
            .filter(Boolean)
            .join(" · ");
    const hint = run.busy ? "enter queues a message" : "? for shortcuts";
    const line = edit.showing()
      ? truncateToWidth(`${name}   ${hint}`, width - 4)
      : footerLine(
          width - 4,
          name,
          usage,
          (s) => paint("accent", s),
          hint,
          (s) => paint("dim", s),
        );
    const notice =
      update.available &&
      !run.busy &&
      ready &&
      terminal.rows >= 12 &&
      width >= 14
        ? [paint("accent", "  " + updateLabel(update.available, width - 4))]
        : [];
    return [
      paint("muted", "  " + line),
      ...notice,
      ...Array.from(statuses.values(), (text) =>
        truncateToWidth(clean(text).replace(/\s+/g, " "), width),
      ),
    ];
  });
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
        progress,
        widgetArea(false),
        pictures.panel,
        editor,
        widgetArea(true),
        footer,
      ].map((component) => ({ component, visible: outsideDialog })),
    ]),
  );
  function header() {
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
                : reload
                  ? "   ·   Pi RPC · dev reload"
                  : "   ·   Pi RPC",
            ),
          `      ${clean(config.cwd)}`,
          "",
        ].map((l) => truncateToWidth(l, width)),
      ),
    );
    if (!scripted && config.args.includes("--no-extensions"))
      chat.note(
        "Other extensions disabled for this run (--no-extensions).",
        true,
      );
    if (scripted)
      chat.note(
        "Auto demo · Scripted replies and usage · Real Bash, trace cleanup and compaction · Esc to stop",
      );
  }
  header();
  function stage(pic: Picture, name: string) {
    pictures.add(pic, name);
    justStaged = true;
  }
  function stagePath(path: string) {
    try {
      stage(attachment(path), path);
    } catch (error) {
      chat.note(String(error), true);
    }
  }
  function preview(path: string) {
    if (
      !paste.preview(path, (file) => {
        try {
          const pic = attachment(file);
          chat.note(`Local preview only: ${file}`);
          chat.picture(pic);
          ui.scrollToBottom();
        } catch (error) {
          chat.note(String(error), true);
        }
      })
    )
      chat.note("Choose a shorter path without control characters.", true);
  }
  async function fromClipboard() {
    const request = (reading = new AbortController());
    const original = state?.sessionId;
    try {
      const pic = await clipboardImage(request.signal);
      if (
        request === reading &&
        ready &&
        !closing &&
        !dialog.active &&
        original === state?.sessionId
      ) {
        try {
          stage(pic, "clipboard");
        } catch (error) {
          chat.note(String(error), true);
        }
      }
    } catch {
      if (request === reading)
        chat.note(
          "No supported clipboard image (up to 10 MiB). Try /image PATH.",
          true,
        );
    } finally {
      if (request === reading) {
        reading = undefined;
        redraw();
      }
    }
  }
  function cancelPaste() {
    paste.cancel();
    reading?.abort();
    reading = undefined;
  }
  function restore(draft: Draft) {
    if (editor.getText() || pictures.count || reading || paste.active) {
      rejected.push(draft);
      chat.note(
        "Rejected draft saved. Use /recover with an empty editor and no staged image.",
      );
      return false;
    } else {
      editor.setText(draft.text);
      pictures.show(draft.pictures);
      if (draft.pictures?.length)
        chat.note("Rejected draft: restored image attachments.");
      return true;
    }
  }
  // Pi accounts for persisted messages, not streamed text deltas. Coalesce
  // bursts (parallel tool results) without polling or rebuilding the chat.
  let usageTimer: ReturnType<typeof setTimeout> | undefined;
  let usageRequest: string | undefined;
  function requestUsage() {
    usageRequest = api.send({ type: "get_session_stats" });
    return usageRequest;
  }
  function scheduleUsage() {
    if (usageTimer || closing || !ready) return;
    usageTimer = setTimeout(() => {
      usageTimer = undefined;
      if (ready && !closing) requestUsage();
    }, 40);
  }
  function refresh(block = false) {
    clearTimeout(usageTimer);
    usageTimer = undefined;
    usageRequest = undefined;
    pressure.cancel();
    if (block) {
      cancelPaste();
      pickerRequest = undefined;
      menu.dismiss();
      statusRequest = undefined;
      ready = false;
      syncFailed = false;
    }
    syncing = api.send({ type: "get_state" });
  }
  function receive(e: Event) {
    if (e.type === "extension_error") {
      chat.note(`Extension error (${e.event}): ${e.error}`, true);
    } else if (e.type === "response") {
      if (
        e.command === "get_state" &&
        reload?.response(e.id, e.success ? e.data : undefined)
      )
        return;
      if (submitting && submitting.id === e.id) {
        if (!e.success) {
          devHandoff?.reset();
          restore(submitting);
        }
        submitting = undefined;
      }
      if (!e.success) {
        if (restoring && e.id === restoring) {
          restoring = undefined;
          restoreFailed = true;
          refresh(true);
        }
        if (restoringEffort && e.id === restoringEffort) {
          restoringEffort = undefined;
          effortFailed = true;
          refresh(true);
        }
        if (selection && selection === e.id) selection = undefined;
        if (e.id === statusRequest?.id) statusRequest = undefined;
        chat.note(e.error, true);
        if (e.command === "switch_session") switching = undefined;
        if (e.command === "new_session") playSample = false;
        if (["new_session", "clone", "switch_session"].includes(e.command))
          refresh(true);
        if (
          !ready &&
          ["get_state", "get_messages", "get_commands"].includes(e.command)
        ) {
          syncFailed = true;
          chat.note(
            "Session refresh failed. Enter /sync to retry or /exit to quit.",
            true,
          );
        }
      } else
        switch (e.command) {
          case "prompt":
            if (e.data.disposition === "handled") refresh(true);
            break;
          case "get_state": {
            if (statusRequest && e.id === statusRequest.id) {
              statusRequest = {
                ...statusRequest,
                state: e.data,
                id: requestUsage(),
              };
              break;
            }
            if (e.id !== syncing) break;
            syncing = undefined;
            if (
              firstSync &&
              config.resumeId &&
              config.resumeId !== e.data.sessionId
            )
              throw Error("Resume stopped: Pi opened a different session.");
            if (
              reload &&
              firstSync &&
              reloadId &&
              reloadId !== "empty" &&
              e.data.sessionId !== reloadId
            )
              throw Error("Reload stopped: Pi opened a different session.");
            if (switching) {
              if (
                switching.id !== e.data.sessionId ||
                switching.path !== e.data.sessionFile ||
                !unchanged(switching)
              )
                throw Error(
                  "Session changed during switch. Reopen a verified session.",
                );
              switching = undefined;
            }
            // Restore once, before the first prompt can be sent. Pi RPC checks
            // the exact provider/id against the available registry and auth.
            const saved = savedModel;
            savedModel = undefined;
            if (
              saved &&
              !e.data.messageCount &&
              !e.data.isStreaming &&
              !e.data.isCompacting &&
              (saved.provider !== e.data.model?.provider ||
                saved.id !== e.data.model.id)
            ) {
              restoring = api.send({
                type: "set_model",
                provider: saved.provider,
                modelId: saved.id,
              });
              break;
            }
            const changed = state?.sessionId !== e.data.sessionId;
            if (changed) {
              devHandoff?.reset();
              checkpoint?.clear();
              cancelPaste();
              usage = null;
              observedSession = undefined;
              edit.finish();
              pressure.reset();
            }
            state = e.data;
            pressure.link(e.data.sessionId, e.id, requestUsage());
            changedSession ||= changed;
            if (changedSession || !ready) {
              ready = false;
              outstanding = new Set(["get_commands", "get_messages"]);
              api.send({ type: "get_messages" });
              api.send({ type: "get_commands" });
            }
            break;
          }
          case "get_session_stats":
            if (statusRequest && e.id === statusRequest.id) {
              const { state: snapshot, command } = statusRequest;
              statusRequest = undefined;
              if (
                snapshot &&
                snapshot.sessionId === e.data.sessionId &&
                snapshot.sessionId === state?.sessionId
              ) {
                state = snapshot;
                chat.addChild(
                  statusPanel(command, snapshot, e.data, profile, skills),
                );
                ui.scrollToBottom();
              } else chat.note("Session changed. Retry /status.", true);
            }
            if (state?.sessionId === e.data.sessionId) {
              const percent = e.data.contextUsage?.percent ?? null;
              if (e.id && e.id === usageRequest) usage = percent;
              if (
                ready &&
                !run.busy &&
                !closing &&
                pressure.sample(e.data.sessionId, e.id, percent) &&
                percent !== null
              )
                chat.addChild(
                  pressureNotice(
                    percent,
                    menu.items.some(
                      (item) => item.name === "context" && !item.source,
                    ),
                  ),
                );
            }
            break;
          case "get_messages":
            if (firstSync && incoming)
              restoredMark = handoffMark(e.data.messages.at(-1));
            run.reconcile(e.data.messages, changedSession, () => {
              run.queued = 0;
              pictures.show();
              rejected.length = 0;
              edit.finish();
              chat.clear();
              header();
            });
            changedSession = false;
            break;
          case "get_commands": {
            menu.items = catalog(e.data.commands, canRecover(), !!reload);
            skills = e.data.commands.filter((c) => c.source === "skill").length;
            break;
          }
          case "get_available_models": {
            if (
              !pickerRequest ||
              e.id !== pickerRequest ||
              editor.getText() ||
              run.busy ||
              dialog.active ||
              !ready
            )
              break;
            pickerRequest = undefined;
            const models = e.data.models
              .map(({ provider, id, name }) => ({
                provider,
                id,
                name: `${provider}/${id}`,
                group: "Model",
                description:
                  provider === state?.model?.provider && id === state.model.id
                    ? "current"
                    : clean(name),
              }))
              .filter((m) => !/[\p{Cc}\p{Cf}]/u.test(m.name));
            if (!models.length)
              chat.note(
                scripted
                  ? "No demo model available."
                  : "No models available. Retry /login, then /model. Check that you are using the same Pi profile.",
                true,
              );
            else
              menu.choose(
                preference
                  ? "Choose model · remember for future pi-hand launches"
                  : "Choose model",
                models,
                (name) => {
                  const model = models.find((m) => m.name === name);
                  if (model && !run.busy && ready)
                    selection = api.send({
                      type: "set_model",
                      provider: model.provider,
                      modelId: model.id,
                    });
                },
              );
            break;
          }
          case "get_available_thinking_levels": {
            if (
              !pickerRequest ||
              e.id !== pickerRequest ||
              editor.getText() ||
              run.busy ||
              dialog.active ||
              !ready
            )
              break;
            pickerRequest = undefined;
            const choices = e.data.levels.map((level) => ({
              name: level,
              group: "Model",
              description: level === state?.thinkingLevel ? "current" : "",
            }));
            if (!choices.length)
              chat.note("No reasoning levels available for this model.");
            else
              menu.choose("Reasoning effort", choices, (name) => {
                const level = e.data.levels.find((l) => l === name);
                if (level && !run.busy && ready)
                  api.send({ type: "set_thinking_level", level });
              });
            break;
          }
          case "set_model": {
            if (restoring && e.id === restoring) {
              restoring = undefined;
              // Pi reapplies profile defaults on model switch. Reapply only the
              // explicit CLI effort, using the session-only RPC before first sync.
              if (requestedEffort)
                restoringEffort = api.send({
                  type: "set_thinking_level",
                  level: requestedEffort,
                });
              else refresh(true);
              break;
            }
            chat.note(`Model: ${e.data.provider}/${e.data.id}`);
            if (selection && selection === e.id) {
              selection = undefined;
              if (preference && !preference.save(e.data))
                chat.note(
                  "Model selected for this session only. Could not save the pi-hand preference.",
                  true,
                );
            }
            refresh();
            break;
          }
          case "set_thinking_level":
            if (restoringEffort && e.id === restoringEffort) {
              restoringEffort = undefined;
              refresh(true);
            } else {
              chat.note("Reasoning effort updated.");
              refresh();
            }
            break;
          case "set_session_name":
            chat.note("Session renamed.");
            refresh();
            break;
          case "clone":
            refresh(true);
            break;
          case "new_session":
            if (e.data.cancelled) playSample = false;
            refresh(true);
            break;
          case "switch_session":
            if (e.data.cancelled) {
              switching = undefined;
              chat.note("Session switch cancelled.");
            }
            refresh(true);
            break;
        }
      if (
        e.success &&
        outstanding.delete(e.command) &&
        outstanding.size === 0
      ) {
        ready = true;
        status(run.busy ? "working" : "idle");
        if (firstSync && !scripted) {
          firstSync = false;
          if (startup?.text.trim()) {
            if (incoming || startup.cancelledHandoff)
              chat.note("Dev handoff cancelled by incoming text.");
            const restored = restore({ text: startup.text });
            startup.text = "";
            if (restored)
              chat.note(
                "Input received during reload. Unsent draft: review and press Enter to send.",
              );
            incoming = undefined;
          }
          if (startup && !reloadId) reload?.request("Deferred restart");
          if (reload && reloadId) {
            chat.reloaded(reloadId !== "empty", Date.now() - reloadStarted);
            const key = incoming;
            incoming = undefined;
            reloadId = undefined;
            if (key) {
              if (
                state &&
                trustedDev(state.sessionId) &&
                key === handoffKey(state, restoredMark) &&
                !state.isStreaming &&
                !state.isCompacting &&
                !state.pendingMessageCount &&
                !run.busy &&
                !closing &&
                !dialog.active &&
                !editor.getText() &&
                !syncFailed &&
                !paste.active &&
                !reading &&
                !pictures.count &&
                !reload.pending &&
                !restoreFailed &&
                !effortFailed &&
                !noModel(state.model)
              ) {
                if (!api.send({ type: "prompt", message: continuation }))
                  chat.note("Could not submit dev handoff.", true);
              } else
                chat.note(
                  "Dev handoff skipped. Check the restored session before continuing.",
                  true,
                );
              restoredMark = undefined;
            }
          }
          if (restoreFailed)
            chat.note(
              "Saved model unavailable. Check /status or choose another with /model before sending a prompt.",
              true,
            );
          if (
            requestedEffort &&
            (effortFailed || state?.thinkingLevel !== requestedEffort)
          ) {
            chat.note(
              `Could not apply --thinking ${requestedEffort}. Current effort: ${state?.thinkingLevel ?? "unknown"}. Check /effort before sending a prompt.`,
              true,
            );
          }
          if (signedIn === false)
            chat.note(
              "Sign-in cancelled or incomplete. Retry /login or use /model to check existing models.",
            );
          if (noModel(state?.model)) chat.note(setupHint);
          else if (signedIn)
            chat.note(
              "Pi setup finished. Use /model to choose a model and /status to check your selection.",
            );
        }
        if (playSample) {
          playSample = false;
          replay();
        }
      }
    } else if (e.type === "extension_ui_request") {
      if (
        scripted &&
        handoff === "cleanup" &&
        review &&
        e.method === "input" &&
        review.accept(e.title, e.placeholder) &&
        run.busy &&
        !run.queued &&
        !closing &&
        !dialog.active
      ) {
        api.send({ type: "extension_ui_response", id: e.id, value: "yes" });
        return;
      }
      switch (e.method) {
        case "notify":
          if (review?.saved(e.message) && e.notifyType === "info")
            chat.note("Demo · Trace kept in history.");
          else chat.note(e.message, e.notifyType === "error");
          break;
        case "setStatus":
          if (e.statusKey === "pi-hand:dev-reload") {
            if (reload && run.busy && state && e.statusText === state.sessionId)
              reload.request("Model requested reload");
          } else if (e.statusKey === "pi-hand:workspace")
            trustedSession = e.statusText;
          else if (e.statusKey === "pi-hand:edit-v1") {
            const event = decodeEdit(e.statusText);
            if (event && !closing) {
              if (!dialog.active)
                edit.play(event, terminal.columns, terminal.rows);
              chat.edit((width) =>
                edit.showing(event) ? [] : [editLine(event, width)],
              );
            }
          } else if (e.statusKey === "pi-hand:auth")
            profile.auth = e.statusText;
          else if (e.statusKey === "pi-hand:account")
            profile.account = e.statusText;
          else if (e.statusKey === "pi-hand:mcp") profile.mcp = e.statusText;
          else if (e.statusKey !== "pi-hand") {
            if (e.statusText) statuses.set(e.statusKey, e.statusText);
            else statuses.delete(e.statusKey);
          }
          break;
        case "setWidget":
          if (e.widgetLines?.length)
            widgets.set(e.widgetKey, {
              below: e.widgetPlacement === "belowEditor",
              rows: e.widgetLines.flatMap((line) => clean(line).split("\n")),
            });
          else widgets.delete(e.widgetKey);
          break;
        case "setTitle":
          break;
        case "set_editor_text":
          if (!reading && !paste.active && !editor.getText())
            editor.setText(e.text);
          break;
        default:
          cancelPaste();
          edit.finish();
          dialog.ask(e);
          status("blocked");
          break;
      }
    } else {
      // First-turn interruption can close RPC before the settled state refresh.
      if (ready && e.type === "message_end" && e.message.role === "user")
        observedSession = state?.sessionId;
      if (e.type === "thinking_level_changed" && state)
        state.thinkingLevel = e.level;
      if (e.type === "agent_settled" && e.aborted) edit.finish();
      if (
        handoff === "cleanup" &&
        review &&
        e.type === "message_end" &&
        e.message.role === "toolResult" &&
        e.message.toolName === "bash" &&
        !e.message.isError &&
        e.message.content.length === 1 &&
        e.message.content[0]?.type === "text"
      )
        review.observe(e.message.content[0].text);
      if (e.type === "message_end") {
        devHandoff?.observe(e.message);
        scheduleUsage();
      }
      const label = run.event(e);
      if (e.type === "agent_start") {
        pressure.cancel();
        status("working");
      }
      if (e.type === "compaction_end" && !e.errorMessage && !e.aborted) {
        pressure.reset();
        scheduleUsage();
      }
      if (
        handoff === "repair" &&
        e.type === "message_end" &&
        e.message.role === "assistant" &&
        e.message.stopReason === "stop" &&
        e.message.content.some(
          (p) => p.type === "text" && p.text.endsWith(repaired),
        )
      )
        handoff = "repaired";
      if (
        handoff === "cleanup" &&
        e.type === "compaction_end" &&
        e.reason === "threshold" &&
        e.result &&
        !e.aborted &&
        !e.errorMessage
      ) {
        chat.note(
          "◆ Context compacted · Pi saved a summary for the next request.",
        );
        handoff = "compacted";
      }
      if (label) {
        devHandoff?.settle(
          label === "Worked for" && !!reload?.pending && !run.queued,
        );
        const next =
          label === "Worked for" && !closing && !run.queued
            ? handoff
            : undefined;
        handoff = undefined;
        review = undefined;
        if (scripted && next === "repaired") {
          review = demoReview();
          handoff = "cleanup";
          api.send({ type: "prompt", message: cleanup });
        } else if (next === "compacted") {
          api.send({
            type: "prompt",
            message: followup,
            images: [attachment(join(root, "tests/assets/footer.png"))],
          });
        }
        status(label === "Failed after" ? "error" : "done");
        refresh();
        if (label === "Worked for" || label === "Reply cut short after")
          pressure.settle(state?.sessionId, syncing);
      }
    }
    clock(run.busy && !dialog.active && !closing);
    redraw();
  }
  function exit() {
    if (closing) {
      restarting = undefined;
      return;
    }
    closing = true;
    cancelPaste();
    edit.finish();
    clock(false);
    if (dialog.active) dialog.cancel();
    if (run.busy) api.send({ type: "abort" });
    api.close();
  }
  async function browse() {
    if (scripted || config.args.includes("--no-session"))
      return chat.note("Session browsing requires saved sessions.", true);
    const id = state?.sessionId;
    const blocked = () =>
      !ready ||
      closing ||
      submitting ||
      run.busy ||
      dialog.active ||
      paste.active ||
      reading ||
      pictures.count ||
      rejected.length ||
      checkpoint?.active ||
      id !== state?.sessionId;
    if (!id || blocked())
      return chat.note(
        "Finish work, clear drafts and discard any checkpoint before switching.",
        true,
      );
    const current = ++browsing;
    try {
      const sessions = await projectSessions(config.cwd, id);
      if (current !== browsing || blocked() || editor.getText()) return;
      if (!sessions.length)
        chat.note("No other saved sessions in this project.");
      else
        menu.choose("Resume project session", sessions, async (name) => {
          const target = sessions.find((s) => s.name === name);
          if (!target || blocked()) return;
          const ticket = ++browsing;
          const valid = await revalidate(config.cwd, id, target).catch(
            () => false,
          );
          if (ticket !== browsing || blocked() || editor.getText()) return;
          if (!valid || !unchanged(target)) {
            chat.note(
              "Session changed or missing. Refresh with /resume.",
              true,
            );
            redraw();
            return;
          }
          ready = false;
          switching = target;
          statusRequest = undefined;
          syncing = undefined;
          api.send({ type: "switch_session", sessionPath: target.path });
        });
    } catch {
      chat.note("Could not list project sessions.", true);
    }
    redraw();
  }
  function submit(text: string, followUp = false) {
    const input = text.trim();
    if (!input) return;
    const cmd = input.split(/\s/, 1)[0]!;
    devHandoff?.reset();
    if (cmd === "/login") {
      ui.scrollToBottom();
      // Never record login arguments in prompt history or forward them to Pi RPC.
      if (scripted)
        return chat.note(
          "The demo needs no account. Launch pi-hand without --demo to sign in.",
        );
      if (input !== cmd)
        return chat.note(
          "Use /login without arguments. Never enter keys in chat.",
          true,
        );
      const fresh = () =>
        ready &&
        !closing &&
        !syncing &&
        !submitting &&
        !switching &&
        !reading &&
        !run.busy &&
        !run.queued &&
        !pictures.count &&
        !rejected.length &&
        !checkpoint?.active &&
        !dialog.active &&
        !paste.active &&
        state?.messageCount === 0 &&
        !observedSession &&
        !state.sessionName &&
        !state.isCompacting &&
        !state.isStreaming &&
        !config.args.includes("--continue") &&
        !config.args.includes("--session");
      const blocked = () =>
        chat.note(
          "Sign-in needs an empty session. Open pi-hand in a new terminal, use /login, then reopen this session.",
        );
      if (!fresh()) return blocked();
      chat.note(
        "Choose a provider. Pi will take over the terminal for sign-in, then pi-hand will reopen. Never enter keys in chat.",
      );
      // Reserve filter input immediately, even while the local catalog loads.
      const current = menu.choose("Loading Pi providers…", [], () => {});
      void discoverProviders()
        .then((providers) => {
          if (closing || !current()) return;
          if (!providers.length) throw Error("Empty provider registry");
          menu.choose("Sign in with Pi · type to filter", providers, (name) => {
            if (!fresh()) return blocked();
            const choice = providers.find((p) => p.name === name);
            if (!choice?.args)
              return chat.note(
                "Configure this provider outside Pi, then restart and use /model.",
              );
            login = choice;
            exit();
          });
          menu.change(editor.getText());
          redraw();
        })
        .catch(() => {
          if (closing || !current()) return;
          menu.dismiss();
          editor.setText("");
          chat.note(
            "Could not load providers. Check your Pi profile and retry /login.",
            true,
          );
          redraw();
        });
      return;
    }
    if (input === "/exit" || input === "/quit") return exit();
    if (reload && cmd === "/reload") {
      if (input === cmd) reload.request("Manual reload");
      else chat.note("Use /reload without arguments.", true);
      return;
    }
    if (input === "/sync" && syncFailed && !ready && !submitting)
      return refresh(true);
    if (!ready || submitting) {
      editor.setText(text);
      chat.note(
        "Pi is busy preparing the session. Press Enter again when ready.",
      );
      return;
    }
    if (scripted && input === "demo" && !run.busy && !pictures.count) {
      // A checkpoint retires pre-compaction measurements. Replay in a fresh sandbox session.
      ready = false;
      playSample = true;
      api.send({ type: "new_session" });
      return;
    }
    editor.addToHistory(text);
    ui.scrollToBottom();
    if (["/checkpoint", "/diff", "/undo", "/discard"].includes(cmd)) {
      if (!checkpoint || !canRecover())
        chat.note("Requires --workspace and trusted pi-hand Bash.", true);
      else if (run.busy) chat.note("Wait for the run to finish first.", true);
      else if ((cmd === "/diff" || cmd === "/discard") && input !== cmd)
        chat.note(`Use ${cmd} without arguments.`, true);
      else {
        try {
          chat.note(checkpoint.command(cmd, input.slice(cmd.length).trim()));
        } catch (error) {
          chat.note(String(error), true);
        }
      }
    } else if (
      localOnly(cmd) &&
      input !== cmd &&
      cmd !== "/image" &&
      cmd !== "/preview" &&
      cmd !== "/detach" &&
      cmd !== "/rename"
    ) {
      chat.note(`Use ${cmd} without arguments.`, true);
    } else if (cmd === "/status" || cmd === "/usage")
      statusRequest = { command: cmd, id: api.send({ type: "get_state" }) };
    else if (input === "/update") {
      void update.refresh().then((message) => {
        if (closing) return;
        chat.note(message);
        const warnings = scripted ? [] : updateWarnings();
        for (const line of warnings) chat.note(line);
        if (update.available && packaged && warnings.length) {
          chat.note(
            "Quit and use the same launcher by absolute path with --update. Verify the destination before confirming.",
          );
        } else if (update.available)
          chat.note(
            packaged
              ? `For global npm or Bun installs, quit and run ${process.platform === "win32" ? "pi-hand.cmd" : "pi-hand"} --update. Otherwise use your original installer.`
              : "Update using your original installer.",
          );
        redraw();
      });
    } else if (input === "/resume") void browse();
    else if (input === "/help") chat.addChild(helpPanel(menu.items));
    else if (input === "/skills") {
      const list = menu.items.filter((item) => item.source === "skill");
      chat.note(
        list.length
          ? list.map((item) => `/${item.name}  ${item.description}`).join("\n")
          : "No skill commands available.",
      );
    } else if (checkpoint?.active && ["/fork", "/new"].includes(cmd))
      chat.note(
        "Use /discard to forget the checkpoint before switching.",
        true,
      );
    else if (["/model", "/effort", "/rename", "/fork"].includes(cmd)) {
      if (run.busy) chat.note("Wait for the run to finish first.", true);
      else if (cmd === "/rename") {
        const name = input.slice(cmd.length).trim();
        if (name) api.send({ type: "set_session_name", name });
        else editor.setText("/rename ");
      } else if (cmd === "/fork") {
        ready = false;
        api.send({ type: "clone" });
      } else if (cmd === "/model")
        pickerRequest = api.send({ type: "get_available_models" });
      else pickerRequest = api.send({ type: "get_available_thinking_levels" });
    } else if (cmd === "/preview") {
      const path = input.slice(cmd.length).trim();
      if (path) preview(resolve(config.cwd, path));
      else {
        const links = localImageLinks(chat.lastImageReply, config.cwd);
        if (!links.length)
          chat.note("No local image links. Use /preview PATH.");
        else
          menu.choose(
            "Local preview only",
            links.map((name) => ({ name, description: "", group: "Image" })),
            preview,
          );
      }
    } else if (cmd === "/detach") {
      const arg = input.slice(cmd.length).trim();
      if (!arg) pictures.show();
      else if (
        !/^#?\d+$/.test(arg) ||
        !pictures.remove(Number(arg.replace("#", "")))
      )
        chat.note(
          "Use /detach N with a staged image number or /detach for all.",
          true,
        );
    } else if (input === "/recover") {
      const draft = rejected.pop();
      if (draft) restore(draft);
      else chat.note("No rejected draft to recover.");
    } else if (cmd === "/image") {
      const path = input.slice(cmd.length).trim();
      if (path) stagePath(path);
      else chat.note("Usage: /image PATH", true);
    } else if (input === "/new") {
      if (!run.busy) {
        ready = false;
        api.send({ type: "new_session" });
      } else
        chat.note("Wait for the run to finish before starting a new session.");
    } else if (
      input === "/context" &&
      menu.items.some((c) => c.name === "context" && !c.source)
    ) {
      const id = api.send({
        type: "prompt",
        message: "/hand context",
        streamingBehavior: "steer",
      });
      if (id) submitting = { id, text };
    } else if (
      input.startsWith("!") ||
      (cmd.startsWith("/") &&
        !menu.items.some((c) => c.source && c.name === cmd.slice(1)))
    ) {
      chat.note("Unsupported command. Use /help for available controls.", true);
    } else {
      if (
        pictures.count &&
        !cmd.startsWith("/") &&
        !state?.model?.input.includes("image")
      ) {
        chat.note("This model does not accept images. Use /detach.", true);
        editor.setText(text);
        return;
      }
      handoff = undefined;
      const slash = cmd.startsWith("/");
      const message = slash ? input.replace(/^(\S+)\s+/, "$1 ") : text;
      const staged = !slash && pictures.count ? pictures.current : undefined;
      const id = api.send({
        type: "prompt",
        message,
        images: staged?.map((item) => item.picture),
        streamingBehavior: followUp ? "followUp" : "steer",
      });
      if (id) {
        devHandoff?.reset(!slash && !reload?.pending);
        submitting = { id, text, pictures: staged };
        if (staged) pictures.show();
      }
    }
    redraw();
  }
  editor.onSubmit = (text) => {
    if (menu.choosing) return;
    menu.dismiss();
    submit(text);
  };
  ui.setFocus(editor);
  const pairedPaste = windowsPaste();
  ui.addInputListener((data) => {
    const eligible =
      ready &&
      !closing &&
      !dialog.active &&
      !paste.active &&
      !reading &&
      !menu.choosing &&
      !/^\s*[!/]/.test(editor.getText());
    if (pairedPaste(data, eligible)) data = "\x16";
    // Pi filters releases for focused components only, after global listeners.
    if (isKeyRelease(data)) return { consume: true };
    const holding = heldDraft();
    if (holding) {
      // Let Pi process cell-size replies after global input listeners.
      if (data.startsWith("\x1b[6;") && data.endsWith("t")) return;
      const quit = matchesKey(data, "ctrl+c") || matchesKey(data, "ctrl+d");
      if (!quit || holding.text) {
        holding.capture(data);
        redraw();
        return { consume: true };
      }
      if (closing) restarting = undefined;
    }
    if (closing) return { consume: true };
    if (dialog.active) {
      if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c"))
        dialog.cancel();
      else if (dialog.readable()) return;
    } else if (paste.active) {
      paste.handle(data, stagePath, (raw) => editor.insertTextAtCursor(raw));
      redraw();
    } else if (reading) {
      if (matchesKey(data, "escape") || matchesKey(data, "ctrl+c")) {
        cancelPaste();
        redraw();
      } else if (
        !matchesKey(data, "enter") &&
        !matchesKey(data, "alt+enter") &&
        !matchesKey(data, "ctrl+v")
      )
        return;
    } else if (
      eligible &&
      (matchesKey(data, "ctrl+v") ||
        (process.platform === "win32" && matchesKey(data, "alt+v")))
    ) {
      menu.dismiss();
      pickerRequest = undefined;
      void fromClipboard();
      redraw();
    } else if (
      ready &&
      !menu.choosing &&
      !/^\s*[!/]/.test(editor.getText()) &&
      paste.offer(data)
    ) {
      menu.dismiss();
      pickerRequest = undefined;
      redraw();
    } else if (
      pictures.count &&
      !menu.choosing &&
      ((matchesKey(data, "backspace") &&
        !editor.getCursor().line &&
        !editor.getCursor().col) ||
        (justStaged && (matchesKey(data, "ctrl+-") || data === "\x1f")))
    ) {
      pictures.remove(pictures.current.at(-1)!.id);
      justStaged = false;
      redraw();
    } else if (pickerRequest && matchesKey(data, "escape")) {
      pickerRequest = undefined;
    } else if (
      menu.handle(
        data,
        editor.getText(),
        (text) => editor.setText(text),
        submit,
      )
    ) {
      redraw();
    } else if (
      menu.choosing &&
      (matchesKey(data, "alt+enter") || matchesKey(data, "ctrl+d"))
    ) {
      menu.dismiss();
      editor.setText("");
      redraw();
    } else if (matchesKey(data, "ctrl+o")) {
      if (!isKeyRepeat(data)) chat.toggle();
    } else if (matchesKey(data, "ctrl+d") && !editor.getText()) exit();
    else if (matchesKey(data, "ctrl+c")) {
      handoff = undefined;
      if (run.busy) api.send({ type: "abort" });
      else if (editor.getText()) editor.setText("");
      else exit();
    } else if (
      matchesKey(data, "escape") &&
      run.busy &&
      !editor.isShowingAutocomplete()
    ) {
      handoff = undefined;
      api.send({ type: "abort" });
    } else if (matchesKey(data, "alt+enter")) {
      const draft = editor.getExpandedText();
      editor.setText("");
      submit(draft, true);
    } else return;
    return { consume: true };
  });
  process.once("SIGTERM", exit);
  process.once("SIGINT", exit);
  try {
    ui.start();
    refresh(true);
    if (packaged && !update.disabled)
      void update.refresh().then(() => {
        if (!closing && update.available) redraw();
      });
    await api.run();
  } catch (error) {
    if (late.text.trim())
      throw new Error(`${error}\n${lostDraft}`, { cause: error });
    throw error;
  } finally {
    reload?.close();
    process.off("SIGINT", exit);
    process.off("SIGTERM", exit);
    closing = true;
    update.stop();
    edit.finish();
    clock(false);
    api.close();
    status("clear");
    try {
      // drainInput disables input dispatch. Keep dispatch live until stop on
      // restart; any printable residue is an unsent draft, never replayed.
      if (process.platform === "win32" && !restarting)
        await terminal.drainInput(250, 80);
    } finally {
      ui.stop({ preserveScreen: true });
    }
  }
  // Only replace this process after Pi and the terminal shut down successfully.
  if (restarting && devLauncher) {
    const args = reloadArgs(config, restarting);
    const id = restarting.messageCount ? restarting.sessionId : "empty";
    // Input raced the final idle check. Reconnect to the verified session
    // with this frontend, keeping the draft out of argv, env and disk. Retry
    // the actual frontend replacement only after the draft is resolved.
    if (late.text.trim()) {
      late.cancelledHandoff = !!outgoing;
      return { reconnect: args, draft: late, id };
    }
    if (process.platform === "win32") {
      if (!process.send) throw Error("Missing dev launcher IPC channel.");
      process.send({ args, id, handoff: outgoing, restartAt });
      process.disconnect?.();
      return;
    }
    process.execve!(
      process.execPath,
      [process.execPath, devLauncher, ...args],
      {
        ...process.env,
        PI_HAND_RELOAD_ID: id,
        PI_HAND_RELOAD_STARTED: String(restartAt),
        PI_HAND_RELOAD_HANDOFF: outgoing ?? "",
      },
    );
    throw Error("Could not restart the dev launcher.");
  }
  if (late.text.trim()) console.error(lostDraft);
  if (login) return login;
  // Only after successful RPC shutdown, not during a switch or an unresolved command.
  if (
    ready &&
    !syncFailed &&
    !submitting &&
    !scripted &&
    !config.args.includes("--no-session") &&
    state?.sessionFile &&
    (state.messageCount > 0 || observedSession === state.sessionId)
  )
    resume(state.sessionFile, config, state.sessionId);
}

async function confirmIsolation(error: HandFlagConflict) {
  console.error(clean(error.message));
  console.error(
    "Duplicate --hand flags. Check `pi list` and Pi extension directories for multiple pi-hand copies.",
  );
  console.error(
    "Retry with pi-hand only? --no-extensions disables other extensions, including MCP and extension-based safeguards, for this run.",
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await new Promise<boolean>((resolve) => {
      rl.once("close", () => resolve(false));
      rl.once("SIGINT", () => resolve(false));
      rl.question("Type yes to retry, or Enter to cancel: ", (answer) =>
        resolve(answer === "yes"),
      );
    });
  } finally {
    rl.close();
  }
}

const lostDraft =
  "Reload failed. Unsent text held during reload was not saved or sent. Please re-enter it.";
const reloadStarted = Number(process.env.PI_HAND_RELOAD_STARTED);
delete process.env.PI_HAND_RELOAD_STARTED;
let incoming = process.env.PI_HAND_RELOAD_HANDOFF;
delete process.env.PI_HAND_RELOAD_HANDOFF;
let reloadId = process.env.PI_HAND_RELOAD_ID;
delete process.env.PI_HAND_RELOAD_ID;
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--version")
  console.log(`pi-hand ${pkg.version}`);
else if (args.length === 1 && args[0] === "--doctor") console.log(doctor());
else if (args.length === 1 && args[0] === "--update") {
  try {
    await selfUpdate(pkg.version);
  } catch {
    console.error(
      "Update failed. Check pi-hand --version and use your original installer.",
    );
    process.exitCode = 1;
  }
} else if (args.includes("--help"))
  console.log(
    usage + "\nType / for commands, /help for controls or ? for shortcuts.",
  );
else if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error("pi-hand requires an interactive terminal.");
  process.exitCode = 1;
} else {
  const sandbox =
    args.length === 1 && args[0] === "--demo" ? await demo() : undefined;
  let recovery: ReloadDraft | undefined;
  try {
    let config: Options = sandbox?.config ?? options(args);
    if (config.devReload && reloadId) recovery = new ReloadDraft();
    let signedIn: boolean | undefined;
    for (;;) {
      let provider: Provider | undefined;
      try {
        const result = await start(config, !!sandbox, signedIn, recovery);
        if (result && "reconnect" in result) {
          recovery = result.draft;
          config = options(result.reconnect);
          config.resumeId = result.id === "empty" ? undefined : result.id;
          incoming = undefined;
          signedIn = undefined;
          continue;
        }
        if (recovery?.text.trim()) break; // Warn in finally on pre-sync exit.
        recovery = undefined;
        provider = result;
      } catch (error) {
        if (
          !(error instanceof HandFlagConflict) ||
          sandbox ||
          config.args.includes("--no-extensions")
        )
          throw error;
        if (!(await confirmIsolation(error))) {
          process.exitCode = 1;
          break;
        }
        config.args.push("--no-extensions");
        continue;
      }
      if (!provider) break;
      signedIn = signIn(config, provider);
    }
  } catch (error) {
    console.error(clean(String(error)));
    process.exitCode = 1;
  } finally {
    if (recovery?.text.trim()) console.error(lostDraft);
    await sandbox?.dispose();
  }
}
