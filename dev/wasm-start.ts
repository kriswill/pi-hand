// What the client module has to know before it starts, as `Config` in
// blood/wasm/client/exports.blood reads it.
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { given, remote } from "./wasm-env.ts";

const week = 604_800_000;
const ahead = (at: number) => -new Date(at).getTimezoneOffset();
/** How far the clock is ahead of UTC, and since when, for the last five years. */
export function zones(now = Date.now()) {
  const from = now - 262 * week;
  const all = [{ from, ahead: ahead(from) }];
  for (let at = from; at < now + week; at += week) {
    if (ahead(at + week) !== ahead(at)) {
      all.push(change(at, at + week));
    }
  }
  return all;
}
/** When between two times the clock was changed, to the minute. */
function change(before: number, after: number) {
  const next = ahead(after);
  while (after - before > 60_000) {
    const middle = Math.floor((before + after) / 2);
    if (ahead(middle) === next) {
      after = middle;
    } else {
      before = middle;
    }
  }
  return { from: after, ahead: next };
}
function small(file: string) {
  try {
    return statSync(file).size > 8192 ? "" : readFileSync(file, "utf8");
  } catch {
    return "";
  }
}
/** What changes from one client to the next in the same terminal. */
export type Round = {
  argv: Array<string>;
  /** The session that `--resume` means. */
  resumed?: { path: string; id: string } | undefined;
  /** How signing in with Pi ended, if that was the last thing. */
  signedIn?: boolean | undefined;
  /** What to ask before Pi starts, or what the user has answered. */
  ask: string;
  trust: string;
  /** tmux passes links on. */
  links?: boolean;
};
export function start(
  { argv, resumed, signedIn, ask, links = false }: Round,
  agent: string,
) {
  return JSON.stringify({
    cwd: process.cwd(),
    home: homedir(),
    windows: process.platform === "win32",
    args: argv,
    settings: given("SETTINGS"),
    extension: given("EXTENSION"),
    session: resumed?.path ?? "",
    expected: resumed?.id ?? "",
    signed_in: signedIn ?? null,
    zones: zones(),
    theme: small(join(agent, "pi-hand-theme.json")),
    model: small(join(agent, "pi-hand-model.json")),
    ask,
    remote: remote(),
    forwards: links,
    env: Object.entries(process.env).map(([name, value = ""]) => ({
      name,
      value,
    })),
  });
}
