import { resolve } from "node:path";
import { Marked } from "@earendil-works/pi-tui";

// Display candidate paths only. No filesystem access, link fetching or shell syntax.
export function localImageLinks(text: string, cwd: string) {
  const paths = new Set<string>();
  if (!text.includes("![")) {
    return [];
  }
  const parser = new Marked();
  // The visitor is synchronous; Marked returns an array of visitor results.
  void parser.walkTokens(parser.lexer(text), (token) => {
    if (
      token.type !== "image" ||
      paths.size >= 12 ||
      typeof token.href !== "string" ||
      token.href.length > 4096
    ) {
      return;
    }
    let path: string;
    try {
      path = decodeURIComponent(token.href);
    } catch {
      return;
    }
    if (
      path.trim() !== path ||
      /^(?:[a-z][\w+.-]*:|\/\/)|[\p{Cs}\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\]/iu.test(path)
    ) {
      return;
    }
    if (!/\.(png|webp|jpe?g|gif)$/i.test(path)) {
      return;
    }
    paths.add(resolve(cwd, path));
  });
  return [...paths];
}
