import { runtimeInfo } from "./doctor.ts";
import { truncateToWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type {
  RpcSessionState,
  SessionStats,
} from "@earendil-works/pi-coding-agent";
import { homedir } from "node:os";
import type { Origin } from "./session-file.ts";
import { clean, lines, paint } from "./view.ts";

const frontend = import.meta.url.endsWith(".ts")
  ? "TypeScript source"
  : "JavaScript";
const count = (n: number) => n.toLocaleString("en-US");
const value = (s: string) => clean(s).replaceAll(/\s+/g, " ");

// Snapshot only the display values. Never put model headers or provider config in a component.
export type Profile = { auth?: string; account?: string; mcp?: string };
export function statusPanel(
  command: "/status" | "/usage",
  state: RpcSessionState,
  stats: SessionStats,
  profile: Profile,
  skills: number,
  { id, origin }: { id?: string; origin?: Origin } = {},
) {
  const model = state.model;
  const context = contextInfo(stats, model);
  const rows = [
    [
      "Model",
      model
        ? `${model.id} · ${state.thinkingLevel} · ${model.provider}`
        : "none",
    ],
    ["Runtime", runtimeInfo()],
    ...(state.sessionName
      ? [["Title", state.sessionName.replaceAll(/\p{Cf}/gu, " ")] as const]
      : []),
    ...(id ? [["ID", id] as const] : []),
    ...(origin ? [originRow(origin)] : []),
    ["Frontend", `${frontend} · ${process.platform}-${process.arch}`],
    ["Account", profile.account || "not reported by Pi"],
    ["Credentials", profile.auth || "not reported by Pi"],
    ["Context", context],
    [
      "This session",
      `replies ${count(stats.assistantMessages)} · tool calls ${count(stats.toolCalls)}`,
    ],
    ["Tokens", usage(stats)],
    [
      "Extras",
      `${profile.mcp ?? "?"} MCP registered at start · ${skills} skill commands · auto-compaction ${state.autoCompactionEnabled ? "on" : "off"}`,
    ],
    ["Session", sessionName(stats)],
  ] as const;
  return lines((width) => [
    "",
    truncateToWidth(
      ` ${paint("accent", "›")} ${paint("text", command)}`,
      width,
    ),
    ...rows.flatMap(([label, text]) => {
      const stacked = width < 34;
      const pad = stacked ? 2 : 16;
      const content = wrapTextWithAnsi(value(text), width - pad);
      const title = " " + paint("muted", label.padEnd(stacked ? 0 : pad - 1));
      if (stacked) {
        return [title, ...content.map((s) => "  " + s)];
      }
      return content.map((s, i) => (i ? " ".repeat(pad) : title) + s);
    }),
    "",
  ]);
}

function originRow({ id = "another session", name, copied }: Origin) {
  const label = copied ? "Fork of" : "Started from";
  return [label, name ? `${id} · ${name}` : id] as const;
}
function contextInfo(stats: SessionStats, model: RpcSessionState["model"]) {
  const ctx = stats.contextUsage;
  const window = ctx?.contextWindow || model?.contextWindow;
  const context =
    ctx?.tokens !== null && ctx?.tokens !== undefined && window && window > 0
      ? `${count(ctx.tokens)} tokens of ${count(window)} (${((100 * ctx.tokens) / window).toFixed(1)}%)`
      : `unknown${window ? ` of ${count(window)}` : ""}`;
  return context;
}
function usage(stats: SessionStats) {
  const { input, cacheRead, cacheWrite, output } = stats.tokens;
  const totalIn = input + cacheRead + cacheWrite;
  const hit = totalIn
    ? ` (${((100 * cacheRead) / totalIn).toFixed(1)}% cached)`
    : "";
  const cost =
    Number.isFinite(stats.cost) && stats.cost > 0
      ? `~$${Number(stats.cost.toPrecision(6))}`
      : "cost unknown";
  return totalIn || output
    ? `in ${count(totalIn)}${hit} · out ${count(output)} · ${cost}`
    : "no usage reported";
}

function sessionName(stats: SessionStats) {
  const file = stats.sessionFile;
  const home = homedir() + "/";
  return file
    ? file.startsWith(home)
      ? "~/" + file.slice(home.length)
      : file
    : "in memory";
}
