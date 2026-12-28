import { expect, test } from "bun:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { catalog, CommandMenu, helpPanel } from "../tui/commands.ts";
import { filter } from "../tui/filter.ts";

test("matches complete names before prefixes, then substrings; no pretend commands", () => {
  const items = catalog([]);
  expect(filter(items, "m")[0]?.name).toBe("model");
  expect(filter(items, "m").some((i) => i.name === "rename")).toBe(true);
  expect(filter(items, "undo")).toHaveLength(0);
  expect(filter(items, "context")).toHaveLength(0);
  for (const width of [12, 28, 36, 80]) {
    for (const line of helpPanel(items).render(width)) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
    }
  }
});

test("picker completes partial changes without executing; choice queries never submit", () => {
  const menu = new CommandMenu(() => 12);
  menu.items = catalog([]);
  let input = "";
  const set = (s: string) => {
    input = s;
    menu.change(s);
  };
  const sent: Array<string> = [];
  const key = (data: string) =>
    menu.handle(data, input, set, (s) => sent.push(s));
  set("/qu");
  key("\r");
  expect(input).toBe("/quit ");
  expect(sent).toEqual([]);
  set("/");
  key("\u001b[B");
  expect(menu.render(30).map(stripTerminalSequences).join("")).toContain(
    "❯ /clone",
  );
  key("\u001b");
  expect(input).toBe("/");
  expect(menu.active).toBe(false);
  menu.choose("Model", menu.items, (s) => sent.push(s));
  set("no-matches");
  expect(key("\r")).toBe(true);
  key("\u001b");
  expect(sent).toEqual([]);
  expect(input).toBe("");
});

test("Tab completes a choice without committing, Escape cancels and Enter commits once", () => {
  const menu = new CommandMenu(() => 20);
  const items = [
    { name: "fixture/sample", group: "Model", description: "current" },
  ];
  const chosen: Array<string> = [];
  const open = () =>
    menu.choose("Choose model", items, (name) => chosen.push(name));
  let draft = "";
  const key = (data: string) =>
    menu.handle(
      data,
      draft,
      (s) => {
        draft = s;
        menu.change(s);
      },
      () => {
        throw Error("unexpected prompt");
      },
    );
  open();
  key("\t");
  expect(draft).toBe("fixture/sample");
  expect(menu.choosing).toBe(true);
  key("\u001b");
  expect(chosen).toEqual([]);
  open();
  key("\t");
  key("\r");
  expect(chosen).toEqual(["fixture/sample"]);
  expect(menu.active).toBe(false);
});
