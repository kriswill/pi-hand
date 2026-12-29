// The overview of `/status` and `/usage`, for native-reading.ts to show in both clients.
import { homedir } from "node:os";
import type { SessionStats } from "@earendil-works/pi-coding-agent";
import type { JsonObject } from "../src/values.ts";
import { runtimeInfo } from "../tui/doctor.ts";
import { statusPanel } from "../tui/status.ts";
import { testModel } from "./pi-fixture.ts";
import { pick, random } from "./native-random.ts";
import { state } from "./session-fixture.ts";

const amount = () => (random(4) ? Math.floor(10 ** (random(100) / 10)) : 0);
const names = [
  "",
  "Fix it",
  "a \u200bb\tc",
  " two  spaces ",
  "名前 と 長い".repeat(6),
];
const files = ["", "/elsewhere/s.jsonl", `${homedir()}/.pi/s.jsonl`];
const accounts = [undefined, "", "Pro plan", "a@b.example · Team"];
const costs = [0, 1e-7, 1.2e-4, 0.1, 1.5, 12.3456, 123_456.75];

function numbers(): SessionStats {
  const [input, output] = [amount(), amount()];
  const [cacheRead, cacheWrite] = [amount(), amount()];
  const contextWindow = random(4) ? 1000 * (1 + random(1000)) : 0;
  const tokens = random(4) ? random(300_000) : null;
  return {
    sessionId: "s",
    sessionFile: pick(files) || undefined,
    userMessages: 1,
    assistantMessages: amount(),
    toolCalls: amount(),
    toolResults: 1,
    totalMessages: 3,
    cost: random(2)
      ? (costs[random(costs.length)] ?? 0)
      : random(1_000_000) / (1 + random(99_999)),
    tokens: { input, output, cacheRead, cacheWrite, total: 0 },
    ...(random(5)
      ? { contextUsage: { tokens, contextWindow, percent: null } }
      : null),
  };
}
type Same = (ask: JsonObject, expected: Array<string>) => void;
export function statusCases(same: Same) {
  for (let i = 0; i < 600; i++) {
    const command = random(2) ? "/status" : "/usage";
    const session = {
      ...state.data,
      sessionName: pick(names) || undefined,
      autoCompactionEnabled: random(2) > 0,
      model: random(5)
        ? testModel({
            id: pick(["m", "模型-x"]),
            contextWindow: random(3) * 9999,
          })
        : undefined,
    };
    const stats = numbers();
    const profile = {
      account: accounts[random(accounts.length)],
      auth: accounts[random(accounts.length)],
      mcp: accounts[random(accounts.length)],
    };
    const skills = random(12);
    const id = pick(["", "3f2a"]);
    const from = pick(["", "77aa"]);
    const name = pick(["", "The original"]);
    const forked = random(2) > 0;
    const copied = random(2) > 0;
    const width = random(3) ? 34 + random(90) : 12 + random(24);
    const origin = forked
      ? { id: from || undefined, name: name || undefined, copied }
      : undefined;
    const panel = statusPanel(command, session, stats, profile, skills, {
      id: id || undefined,
      origin,
    });
    const defined = JSON.stringify(profile);
    same(
      {
        ask: "status",
        text: command,
        state: JSON.stringify(session),
        stats: JSON.stringify(stats),
        profile: defined,
        runtime: runtimeInfo(),
        frontend: `TypeScript source · ${process.platform}-${process.arch}`,
        home: homedir(),
        skills,
        id,
        forked,
        copied,
        from,
        from_name: name,
        width,
      },
      [...panel.render(width)],
    );
  }
}
