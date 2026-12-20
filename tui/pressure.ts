import { rgbColor, styleText, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { monochrome } from "./activity.ts";
import { lines } from "./view.ts";

// Correlate the existing settlement refresh: get_state -> get_session_stats.
// Navigation, a new run and other reads must never reuse its authorization.
export function pressureWatch() {
  let warned = false;
  let ticket: { session: string; state?: string; stats?: string } | undefined;
  function cancel() {
    ticket = undefined;
  }
  function reset() {
    cancel();
    warned = false;
  }
  function settle(session?: string, state?: string) {
    ticket = session && state ? { session, state } : undefined;
  }
  function link(session: string, state?: string, stats?: string) {
    if (
      state &&
      stats &&
      ticket?.state === state &&
      ticket.session === session
    ) {
      ticket = { session, stats };
    }
  }
  function sample(
    session: string,
    stats: string | undefined,
    percent: number | null,
  ) {
    if (!stats || ticket?.stats !== stats) {
      return false;
    }
    const expected = ticket.session;
    cancel();
    if (
      session !== expected ||
      percent === null ||
      !Number.isFinite(percent) ||
      percent < 0
    ) {
      return false;
    }
    if (percent < 75) {
      warned = false;
    }
    if (percent < 85 || warned) {
      return false;
    }
    warned = true;
    return true;
  }
  return { settle, link, sample, cancel, reset };
}

export function pressureNotice(percent: number, contextCommand: boolean) {
  const message =
    `The context is ${Math.round(percent)}% full.` +
    (contextCommand
      ? " Use /context to review older Bash results."
      : " Use /status to check usage.");
  return lines((width) => [
    "",
    ...wrapTextWithAnsi(message, width - 2).map(
      (row) =>
        " " +
        (monochrome
          ? row
          : styleText(row, { fg: rgbColor(242, 184, 75) }, "truecolor")),
    ),
  ]);
}
