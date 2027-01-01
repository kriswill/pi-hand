// The README and the page of each feature: every link to a file or a heading leads somewhere.
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { runtimeFiles } from "../scripts/runtime.mjs";

const root = join(import.meta.dir, "..");
const features = "docs/features";
const pages = [
  "README.md",
  ...readdirSync(join(root, features)).map((name) => `${features}/${name}`),
];
const read = (path: string) => readFileSync(join(root, path), "utf8");
/** Without code blocks: a `#` there is a comment, and a bracket is not a link. */
const prose = (path: string) =>
  read(path).replaceAll(/^```[\s\S]*?^```$/gmu, "");

/** The anchors that GitHub makes of the headings, and those written by hand. */
function anchors(path: string) {
  const seen = new Map<string, number>();
  const headings = Array.from(
    prose(path).matchAll(/^#{1,6} +(.+)$/gmu),
    ([, title = ""]) => {
      const slug = title
        .replaceAll(/\[([^\]]*)\]\([^)]*\)/gu, "$1")
        .trim()
        .toLowerCase()
        .replaceAll(/[^\p{L}\p{N}\p{M}_ -]/gu, "")
        .replaceAll(" ", "-");
      const count = seen.get(slug) ?? 0;
      seen.set(slug, count + 1);
      return count ? `${slug}-${count}` : slug;
    },
  );
  const own = Array.from(
    prose(path).matchAll(/<a id="([^"]+)"/gu),
    ([, id = ""]) => id,
  );
  return new Set([...headings, ...own]);
}
/** The links of a page that do not leave the repository. */
const links = (path: string) =>
  Array.from(
    prose(path)
      .replaceAll(/`[^`\n]*`/gu, "")
      .matchAll(/\]\(([^)\s]+)\)/gu),
    ([, link = ""]) => link,
  ).filter((link) => !/^[a-z]+:/u.test(link));
function problem(page: string, link: string) {
  const [file = "", anchor] = link.split("#");
  const full = file ? join(root, dirname(page), file) : join(root, page);
  if (!existsSync(full) || !statSync(full).isFile()) {
    return `${page}: no file for ${link}`;
  }
  return anchor === undefined || anchors(relative(root, full)).has(anchor)
    ? undefined
    : `${page}: no heading for ${link}`;
}

test("every relative link and anchor in the README and the feature pages exists", () => {
  const all = pages.flatMap((page) =>
    links(page).map((link) => problem(page, link)),
  );
  expect(all.length).toBeGreaterThan(pages.length);
  expect(all.filter((found) => found !== undefined)).toEqual([]);
});

test("the README leads to every feature page, and the packages have them all", () => {
  const linked = new Set(links("README.md"));
  const shipped = new Set(runtimeFiles(root));
  const own = pages.filter((page) => page !== "README.md");
  expect(own.filter((page) => !linked.has(page))).toEqual([]);
  expect(own.filter((page) => !shipped.has(page))).toEqual([]);
});
