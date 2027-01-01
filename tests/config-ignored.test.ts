// Names that a settings file has for nothing: unknown ones, and [client] in a project.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { sha256 } from "../src/config/file.ts";
import { resolvePin } from "../src/config/resolve.ts";
import { ConfigSession } from "../src/config/session.ts";
import { report } from "../src/config/show.ts";
import { layeredPin } from "../src/config/source.ts";
import { merge } from "../src/config/schema.ts";
import { memory, operator, tree } from "./config-fixture.ts";
import { required } from "./required.ts";

const t = tree();
afterAll(t.remove);
const host = {
  platform: "linux",
  home: t.at("home"),
  env: { XDG_CONFIG_HOME: t.at("cfg"), XDG_STATE_HOME: t.at("state") },
};
const personal = "cfg/pi-hand/config.toml",
  project = "repo/.pi-hand/config.toml";
beforeEach(() => {
  for (const name of ["cfg", "repo", "state"]) {
    rmSync(t.at(name), { recursive: true, force: true });
  }
  t.dir("repo/.git");
});
const pin = () => layeredPin(t.at("repo"), host);
test("[client] is the user's own: shown with its source, outside the identifier, ignored in a project", async () => {
  const none = await report(pin(), memory(), host);
  expect(none.text).toMatch(/wasm +false +built in/);
  t.write(personal, "[client]\nwasm = true");
  const mine = await report(pin(), memory(), host);
  expect(mine.text).toMatch(/wasm +true +personal/);
  const id = /Effective settings · ([0-9a-f]{12})/;
  expect(id.exec(mine.text)?.[1]).toBe(required(id.exec(none.text)?.[1]));
  const explicit = t.write("exp.toml", "client.wasm = false");
  const selected = await report({ explicit, via: "--config" }, memory(), host);
  expect(selected.text).toMatch(/wasm +false +selected/);
  const why =
    "client. A project file cannot choose the client, telemetry, feedback, edits or strategy";
  for (const text of ["[client]\nwasm = false", "client = 1"]) {
    t.write(project, text);
    const store = memory();
    const waiting = await report(pin(), store, host);
    expect(waiting.text).toMatch(/project +blocked/);
    expect(waiting.text).toContain(`Ignored: ${why}.\n`);
    const session = new ConfigSession(pin(), store);
    const op = operator(true);
    expect(await session.refresh(op)).toBe(true);
    expect(op.notes).toEqual([`Ignored in ${t.at(project)}: ${why}.`]);
    const used = await report(pin(), store, host);
    expect(used.ok).toBe(true);
    expect(used.text).toMatch(/project +used/);
    expect(used.text).toMatch(/wasm +true +personal/);
  }
});
test("ignored names are printed safely, three at most, and warned about once", async () => {
  const text = '"a\\u001bb" = 1\nc = 1\nd = 1\n[pictx]\nintroducton = "HIDDEN"';
  const names = "pictx.introducton, a\uFFFDb, c and 1 more";
  const explicit = t.write("exp.toml", text);
  t.write(personal, text);
  for (const [files, file] of [
    [pin(), t.at(personal)],
    [{ explicit, via: "--config" as const }, explicit],
  ] as const) {
    const shown = await report(files, memory(), host);
    expect(shown.text).toContain(
      `${file}\n${" ".repeat(21)}Ignored: ${names}.\n`,
    );
    expect(shown.text).not.toContain("HIDDEN");
    expect(shown.text).toContain(`Effective settings · ${merge([]).revision}`);
    const session = new ConfigSession(files, memory());
    const op = operator();
    await session.refresh(op);
    await session.refresh(op);
    expect(op.notes).toEqual([`Ignored in ${file}: ${names}.`]);
    expect(session.current?.config).toEqual(merge([]).config);
  }
});
test("an empty name is shown, and a long one is cut", async () => {
  const long = "k".repeat(300);
  t.write(personal, `"" = 1\n${long} = 1\npictx."" = 1`);
  const op = operator();
  await new ConfigSession(pin(), memory()).refresh(op);
  expect(op.notes).toEqual([
    `Ignored in ${t.at(personal)}: pictx."", "", ${"k".repeat(39)}….`,
  ]);
});
test("without guidance the user's own file is named once, and a project's stays closed", async () => {
  t.write(personal, "[client]\nwam = true");
  t.write(project, "colors = 1");
  const session = new ConfigSession(pin(), {
    ...memory(),
    trusted: () => {
      throw Error("asked about the project");
    },
  });
  const op = operator();
  await session.warnIgnored(op);
  await session.warnIgnored(op);
  expect(op.notes).toEqual([`Ignored in ${t.at(personal)}: client.wam.`]);
  expect(session.current).toBeUndefined();
});
test("an approval covers the ignored names, and is unchanged without any", async () => {
  const digest = async (text: string) => {
    t.write(project, text);
    return required((await resolvePin(pin(), memory())).pending).digest;
  };
  const known = 'pictx.guide="off"';
  expect(await digest(known)).toBe(sha256(known));
  // The whole name counts, also where only its start is shown.
  const name = "k".repeat(300);
  const text = `${name}=1`;
  expect(await digest(text)).toBe(sha256(JSON.stringify([text, [name]])));
  const later = `${known}\ncolors=1`;
  const saved = await digest(later);
  // What a version that knows this key would look for.
  expect(saved).not.toBe(sha256(later));
  expect(await digest(later)).toBe(saved);
  const access = memory();
  access.approve(t.at(project), sha256(later));
  expect((await resolvePin(pin(), access)).pending).toBeDefined();
  access.approve(t.at(project), saved);
  expect((await resolvePin(pin(), access)).pending).toBeUndefined();
});
