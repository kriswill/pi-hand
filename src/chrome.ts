import { present } from "./values.ts";
import { ink } from "./colors.ts";
import type { Keys } from "./live.ts";
import { homedir } from "node:os";
import { CustomEditor } from "@earendil-works/pi-coding-agent";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import pkg from "../package.json" with { type: "json" };

const emptyKeys: Keys = () => "";

export function mountChrome(ctx: ExtensionContext, working: () => boolean) {
  let binding: Keys = emptyKeys;
  header(ctx);
  // Use the native editor's padding for the prompt. No changes to cursor coordinates,
  // completion rows, pasted text or key handling.

  if (!ctx.ui.getEditorComponent()) {
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      binding = (id) => keys.getKeys(id).join("/");
      return new (class extends CustomEditor {
        override setPaddingX(padding: number) {
          super.setPaddingX(Math.max(2, padding));
        }
        override render(width: number) {
          const lines = super.render(width);
          const first = lines[1];
          if (!first?.startsWith("  ") || width < 6) {
            return lines;
          }
          let body = first.slice(2);
          if (!this.getText() && !this.isShowingAutocomplete()) {
            const prompt = working()
              ? "Write to the model; it reads this before its next step"
              : "Ask anything · / commands · @ files";
            const hint = truncateToWidth(
              prompt,
              width - this.getPaddingX() - 2,
            );
            const cells = visibleWidth(hint);
            if (cells && body.endsWith(" ".repeat(cells))) {
              body =
                body.slice(0, -cells).trimEnd() +
                ink(ctx.ui.theme, "muted", hint);
            }
          }
          lines[1] = ink(ctx.ui.theme, "accent", "› ") + body;
          return lines;
        }
      })(tui, theme, keys);
    });
  }
  return binding;
}

function header(ctx: ExtensionContext) {
  ctx.ui.setHeader((_tui, theme) => ({
    invalidate() {},
    render(width) {
      const title =
        theme.bold("pi-hand") + theme.fg("dim", `  v${pkg.version}`);
      const model = [ctx.model?.id, ctx.thinkingLevel, ctx.model?.provider]
        .filter(Boolean)
        .join(" · ");
      const path = ctx.cwd.startsWith(homedir() + "/")
        ? "~" + ctx.cwd.slice(homedir().length)
        : ctx.cwd;
      const lines = [
        title,
        theme.italic("A terminal and a free hand."),
        "",
        model,
        stripTerminalSequences(path),
      ];
      const mark = [" ⢀⣀⣀⣀⣀⡀ ", " ⠉⡏⠉⢹⠉⠁ ", "  ⡇  ⢸  ", " ⢀⡇  ⢸⡀ ", " ⠈⠁  ⠈⠁ "];
      return lines.map((line, i) => {
        const logo =
          width < 46
            ? ""
            : theme.fg(i < 2 ? "accent" : "muted", present(mark[i])) + "  ";
        return truncateToWidth(
          ` ${logo}${i ? theme.fg("muted", line) : line}`,
          width,
        );
      });
    },
  }));
}
