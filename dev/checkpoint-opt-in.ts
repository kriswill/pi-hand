// Local, session-specific consent. Not inherited via dotenv or Git history.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { objectJSON } from "../src/values.ts";
import { setupCheckpoints } from "./working-checkpoint.ts";
import { recallDestination } from "../src/context/recall.ts";
export function binding(file: string) {
  return createHash("sha256").update(file).digest("hex");
}
function option(root: string) {
  try {
    const path = join(root, ".scratch", "working-checkpoint.json");
    const st = lstatSync(path);
    if (
      !st.isFile() ||
      st.size > 1024 ||
      st.uid !== process.getuid?.() ||
      (st.mode & 0o077) !== 0
    ) {
      return;
    }
    const cfg = objectJSON(readFileSync(path, "utf8"));
    if (
      cfg.frontend !== process.ppid ||
      typeof cfg.session !== "string" ||
      typeof cfg.provider !== "string" ||
      typeof cfg.model !== "string"
    ) {
      return;
    }
    return { session: cfg.session, provider: cfg.provider, model: cfg.model };
  } catch {
    return;
  }
}
export function devCheckpoints(
  pi: ExtensionAPI,
  root: string,
  install: () => void,
) {
  const cfg = option(root);
  if (!cfg) {
    install();
    return;
  }
  const selected = (ctx: ExtensionContext) =>
    binding(ctx.sessionManager.getSessionFile() ?? "") === cfg.session;
  const trusted = (ctx: ExtensionContext) =>
    selected(ctx) &&
    ctx.cwd === root &&
    ctx.sessionManager.getHeader()?.cwd === root &&
    ctx.sessionManager.getCwd() === root &&
    ctx.isProjectTrusted() &&
    ctx.mode === "rpc";
  const allowed = (ctx: ExtensionContext) =>
    trusted(ctx) &&
    pi.getFlag("standalone-hand") === true &&
    pi.getFlag("standalone-hand-client") === true &&
    !pi.getFlag("standalone-hand-pictx") &&
    ctx.model?.provider === cfg.provider &&
    ctx.model.id === cfg.model &&
    !!recallDestination(ctx);
  setupCheckpoints(pi, selected, allowed, install);
}
