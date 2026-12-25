import { afterAll, beforeEach, expect, test } from "bun:test";
import { chmodSync, existsSync, readdirSync, rmSync } from "node:fs";
import { resolvePin } from "../src/config/resolve.ts";
import type { Access } from "../src/config/resolve.ts";
import { ConfigSession } from "../src/config/session.ts";
import { report } from "../src/config/show.ts";
import { layeredPin, stateHome } from "../src/config/source.ts";
import { personalState } from "../src/config/state.ts";
import { merge, parseSettings } from "../src/config/schema.ts";
import { tree } from "./config-fixture.ts";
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
  t.dir("home");
});
const pin = () => layeredPin(t.at("repo"), host);
// Answers for the two questions the resolver asks, held in memory.
function memory(trust: boolean | null = true) {
  const grants = new Map<string, string>();
  const access: Access & {
    trust: boolean | null;
    approve: (file: string, digest: string) => void;
    revoke: () => void;
  } = {
    trust,
    trusted: () => access.trust,
    approved: (file) => grants.get(file),
    approve: (file, digest) => void grants.set(file, digest),
    revoke: () => grants.clear(),
  };
  return access;
}
// Records dialogs and notices; answers in order, or refuses when none is left.
function operator(...answers: Array<boolean>) {
  const asked: Array<string> = [],
    notes: Array<string> = [];
  return {
    asked,
    notes,
    note: (text: string) => void notes.push(text),
    confirm: async (_title: string, text: string) => {
      asked.push(text);
      return answers.shift() ?? false;
    },
  };
}

const layer = async (origin: "personal" | "project", text: string) => ({
  origin,
  settings: await parseSettings(text),
});

test("keys merge; a present reminder table replaces the whole inherited one", async () => {
  const mine = await layer(
    "personal",
    '[pictx]\nguide="off"\n[pictx.reminders]\n20="A"\n40="B"',
  );
  const inherit = merge([
    mine,
    await layer("project", 'pictx.introduction="P"'),
  ]);
  expect(inherit.config.guide).toBe("off");
  expect([...inherit.config.reminders.keys()]).toEqual([20, 40]);
  expect(inherit.origins).toEqual({
    guide: "personal",
    introduction: "project",
    reminders: "personal",
  });
  const replace = merge([
    mine,
    await layer("project", 'pictx.reminders.60="C"'),
  ]);
  expect([...replace.config.reminders]).toEqual([[60, "C"]]);
  const empty = merge([mine, await layer("project", "[pictx.reminders]")]);
  expect(empty.config.reminders.size).toBe(0);
  expect(empty.origins.reminders).toBe("project");
  // The identifier follows effective values, not which file supplied them.
  const one = merge([await layer("personal", 'pictx.introduction="Z"')]);
  const two = merge([await layer("project", 'pictx.introduction="Z"')]);
  expect(one.revision).toBe(two.revision);
  expect(one.revision).toMatch(/^[0-9a-f]{12}$/);
  expect(merge([]).revision).not.toBe(one.revision);
  expect(merge([]).config).toMatchObject({ guide: "inline" });
});
test("natural pictx wording is fine; commands, markers and bad values are not", async () => {
  for (const text of [
    "Keep large outputs focused. Use pictx when earlier results stop helping.",
    "At the next task boundary, check pictx for obsolete results.",
    "Use pictx to review earlier results. Prefer selective cleanup.",
    "Consider reviewing with pictx. Apply judgement.",
  ]) {
    const { reminders } = await parseSettings(
      `pictx.reminders.20=${JSON.stringify(text)}`,
    );
    expect(reminders?.get(20)).toBe(text);
  }
  for (const text of [
    "Run pictx apply now",
    "Run pictx `export`",
    "Use pi-hand:reload",
    "[pi-hand: approved]",
    "a\nb",
    "x\u202Ey",
    "a".repeat(241),
    " ",
  ]) {
    const value = JSON.stringify(text);
    await expect(
      parseSettings(`pictx.introduction=${value}`),
    ).rejects.toThrow();
  }
  for (const text of [
    "unknown=1",
    "pictx=true",
    "pictx.guide=0",
    'pictx.guide="on"',
    "pictx.x=1",
    "pictx.reminders=[]",
    "pictx.reminders=1979-05-27",
    'pictx.reminders.0="x"',
    'pictx.reminders.100="x"',
    'pictx.reminders."2.5"="x"',
    "pictx.reminders.20=false",
  ]) {
    await expect(parseSettings(text)).rejects.toThrow();
  }
  await expect(parseSettings("[pictx\nSECRET=1")).rejects.toThrow(
    /^(?!.*SECRET)/,
  );
});
test("missing files mean defaults; project files need saved trust and approval", async () => {
  const access = memory(null);
  const states = async () =>
    (await resolvePin(pin(), access)).rows.map((r) => r.state);
  expect(await states()).toEqual(["none", "none"]);
  // Invalid contents are irrelevant, and unopened, until Pi trusts the folder.
  t.write(project, "SECRET=");
  const blocked = await resolvePin(pin(), access);
  expect(blocked.problem).toBeUndefined();
  expect(blocked.rows[1]?.note).toContain("no saved Pi trust");
  access.trust = false;
  expect((await resolvePin(pin(), access)).rows[1]?.note).toContain(
    "does not trust",
  );
  access.trust = true;
  const invalid = await resolvePin(pin(), access);
  expect(invalid.problem).toContain("is not valid TOML.");
  expect(invalid.problem).not.toContain("SECRET");
  t.write(project, 'pictx.guide="off"');
  expect((await resolvePin(pin(), access)).pending).toBeDefined();
  expect(await states()).toEqual(["none", "blocked"]);
});
test("approval covers exact contents at one path and ends with trust", async () => {
  t.write(personal, 'pictx.introduction="Mine"');
  t.write(project, 'pictx.introduction="Theirs"');
  const store = memory();
  const session = new ConfigSession(pin(), store);
  const text = () => session.current?.config.introduction;

  const nobody = { note: () => undefined };
  expect(await session.refresh(nobody)).toBe(true);
  expect(text()).toBe("Mine");
  const no = operator(false);
  await session.refresh(no);
  await session.refresh(no);
  expect([text(), no.asked.length]).toEqual(["Mine", 1]);
  expect(no.asked[0]).toContain("Introduction: Theirs");
  // A new session may ask again; a change always does.
  const again = new ConfigSession(pin(), store);
  await again.refresh(operator(true));
  expect(again.current?.config.introduction).toBe("Theirs");
  t.write(project, 'pictx.introduction="Changed"');
  const changed = operator(false);
  await again.refresh(changed);
  expect([again.current?.config.introduction, changed.asked.length]).toEqual([
    "Mine",
    1,
  ]);
  // Invalid edits keep approved settings, but not past a withdrawal.
  t.write(project, 'pictx.introduction="Theirs"');
  await again.refresh(operator());
  expect(again.current?.config.introduction).toBe("Theirs");
  t.write(project, "bad=");
  const bad = operator();
  await again.refresh(bad);
  await again.refresh(bad);
  expect(again.current?.config.introduction).toBe("Theirs");
  expect(bad.notes).toHaveLength(1);
  store.revoke();
  await again.refresh(bad);
  expect(again.current?.config.introduction).toBe("Mine");
  expect(bad.notes.at(-1)).toContain("withdrawn");
});
test("missing trust says what the launcher knows about saving it", async () => {
  t.write(project, "");
  for (const [trust, how] of [
    [undefined, "run pi here and use /trust"],
    ["run pi-hand config show", "run pi-hand config show"],
  ]) {
    const { rows } = await resolvePin({ ...pin(), trust }, memory(null));
    expect(rows[1]?.note).toBe(`no saved Pi trust for this folder; ${how}`);
  }
});
test("text that draws nothing or an unusual blank is refused by code point", async () => {
  const hidden =
    "\u00A0\u00AD\u034F\u115F\u1680\u17B4\u180B\u2003\u200B\u2028\u2800\u3000\u3164\uFE00\uFE0F\uFFA0\u{13441}\u{13442}\u{16FE4}\u{1D159}\u{E0041}\u{E0100}";
  for (const char of hidden) {
    const code = required(char.codePointAt(0)).toString(16).toUpperCase();
    const value = JSON.stringify(`Keep${char}notes`);
    for (const key of ["introduction", "reminders.20"]) {
      await expect(parseSettings(`pictx.${key}=${value}`)).rejects.toThrow(
        new RegExp(`without U\\+0{0,2}${code}$`, "u"),
      );
    }
  }
  await expect(
    parseSettings('pictx.introduction="Mind the gap ❤\uFE0F"'),
  ).rejects.toThrow(
    "introduction must be one line of visible text, without U+FE0F",
  );
  const plain = "Garde les réponses — 保留 证据 🚀";
  const { introduction } = await parseSettings(
    `pictx.introduction=${JSON.stringify(plain)}`,
  );
  expect(introduction).toBe(plain);
});
test("the dialog promises to ask only for versions not yet decided on", async () => {
  t.write(project, 'pictx.introduction="One"');
  const session = new ConfigSession(pin(), memory());
  const op = operator(false, true);
  await session.refresh(op);
  expect(op.asked[0]).toEndWith(
    "Another version of the file asks again, unless you already decided on it.",
  );
  t.write(project, 'pictx.introduction="Two"');
  await session.refresh(op);
  t.write(project, 'pictx.introduction="One"');
  await session.refresh(op);
  expect(op.asked).toHaveLength(2);
});
test("withdrawn settings name both causes, trust and a newer approval", async () => {
  const text =
    "Project pi-hand settings withdrawn: trust was removed or another version was approved.";
  for (const cause of ["trust", "approval"]) {
    t.write(project, 'pictx.introduction="One"');
    const access = memory();
    const session = new ConfigSession(pin(), access);
    await session.refresh(operator(true));
    t.write(personal, "bad=");
    if (cause === "trust") {
      access.trust = false;
    } else {
      // Another session approved a newer version of the same file.
      access.approve(t.at(project), "b".repeat(64));
    }
    const op = operator();
    expect(await session.refresh(op)).toBe(true);
    expect(op.notes[0]).toBe(text);
    expect(session.current?.layers).toEqual([]);
    rmSync(t.at(personal));
  }
});
test("closed and refused approvals stop this send and ask again", async () => {
  t.write(project, 'pictx.introduction="Shown"');
  const session = new ConfigSession(pin(), memory());
  const op = operator(true);
  for (const confirm of [
    async () => undefined,
    async () => {
      throw Error("closed");
    },
  ]) {
    expect(await session.refresh({ ...op, confirm })).toBe(false);
    expect(op.notes.at(-1)).toContain("dismissed. Nothing was sent.");
  }
  expect(await session.refresh(op)).toBe(true);
  expect(session.current?.config.introduction).toBe("Shown");
});
test("a Yes sends nothing when the file changed during the dialog", async () => {
  const file = t.at(project);
  const access = memory();
  // The second session already has valid settings. It must not fall back to them.
  for (const warm of [false, true]) {
    for (const [change, why] of [
      [() => t.write(project, 'pictx.introduction="Swapped"'), "changed while"],
      [() => t.write(project, "bad="), "not valid TOML"],
      [() => rmSync(file), "no file"],
      [() => (access.trust = false), "does not trust"],
    ] as const) {
      access.trust = true;
      access.revoke();
      t.write(project, 'pictx.introduction="Before"');
      const session = new ConfigSession(pin(), access);
      if (warm) {
        await session.refresh(operator(true));
      }
      const before = session.current;
      t.write(project, 'pictx.introduction="Shown"');
      const op = operator();
      const confirm = async () => {
        change();
        return true;
      };
      expect(await session.refresh({ ...op, confirm })).toBe(false);
      expect(session.current).toBe(before);
      expect(op.notes).toHaveLength(1);
      expect(op.notes[0]).toContain(why);
      expect(op.notes[0]).toEndWith("Nothing was sent.");
      access.trust = true;
      t.write(project, 'pictx.introduction="Next"');
      const again = operator(true);
      expect(await session.refresh(again)).toBe(true);
      expect(again.asked).toHaveLength(1);
      expect(session.current?.config.introduction).toBe("Next");
    }
  }
});
test("a Yes that cannot be saved sends nothing and asks again", async () => {
  t.write(project, 'pictx.introduction="Shown"');
  t.dir("state");
  chmodSync(t.at("state"), 0o777);
  const store = {
    trusted: () => true,
    ...personalState(stateHome(host), host),
  };
  const session = new ConfigSession(pin(), store);
  const op = operator(true, true);
  expect(await session.refresh(op)).toBe(false);
  expect(session.current).toBeUndefined();
  expect(op.notes).toEqual([
    `Could not save the approval: directory ${t.at("state")} can be changed by other users; remove group/other write access. Nothing was sent.`,
  ]);
  chmodSync(t.at("state"), 0o700);
  expect(await session.refresh(op)).toBe(true);
  expect(op.asked).toHaveLength(2);
  expect(session.current?.config.introduction).toBe("Shown");
});
test("an external state root other users can write to is refused", () => {
  const state = personalState(stateHome(host), host);
  const digest = "a".repeat(64);
  state.approve("/a", digest);
  for (const mode of [0o775, 0o757]) {
    chmodSync(t.at("state"), mode);
    expect(() => state.approve("/a", digest)).toThrow(
      `directory ${t.at("state")} can be changed by other users`,
    );
    expect(state.approved("/a")).toBeUndefined();
    expect(state.claim("x")).toBe("failed");
  }
  chmodSync(t.at("state"), 0o755);
  expect(state.approved("/a")).toBe(digest);
  expect(state.claim("x")).toBe("new");
});
test("cold invalid stops; later invalid keeps the snapshot; missing personal is valid", async () => {
  t.write(personal, 'pictx.unknown="SECRET"');
  const session = new ConfigSession(pin(), memory());
  const op = operator();
  expect(await session.refresh(op)).toBe(false);
  expect(session.current).toBeUndefined();
  expect(op.notes[0]).toMatch(/unknown key.*Nothing was sent/);
  expect(op.notes[0]).not.toContain("SECRET");
  t.write(personal, 'pictx.guide="off"');
  expect(await session.refresh(op)).toBe(true);
  t.write(personal, "bad=");
  expect(await session.refresh(op)).toBe(true);
  expect([session.current?.config.guide, session.stale]).toEqual(["off", true]);
  rmSync(t.at(personal));
  await session.refresh(op);
  expect(session.stale).toBe(false);
  expect(session.current?.config.guide).toBe("inline");
});
test("an explicit file replaces both layers and must stay present", async () => {
  t.write(personal, 'pictx.guide="off"');
  const path = t.write("exp.toml", "");
  const chosen = { explicit: path, via: "--config" as const };
  const session = new ConfigSession(chosen, memory());
  const op = operator();
  await session.refresh(op);
  expect(session.current?.config.guide).toBe("inline");
  rmSync(path);
  expect(await session.refresh(op)).toBe(true);
  expect(op.notes).toHaveLength(1);
  expect(await new ConfigSession(chosen, memory()).refresh(op)).toBe(false);
});
test("a project file created after launch is not picked up", async () => {
  const session = new ConfigSession(pin(), memory());
  t.write(project, 'pictx.guide="off"');
  const op = operator(true);
  await session.refresh(op);
  expect([session.current?.config.guide, op.asked.length]).toEqual([
    "inline",
    0,
  ]);
});
test("show agrees with the session, writes nothing and never prints wording", async () => {
  t.write(
    personal,
    '[pictx]\nintroduction="PRIVATE"\n[pictx.reminders]\n20="PRIVATE"',
  );
  t.write(project, '[pictx]\nguide="off"\n[pictx.reminders]');
  const store = memory();
  const waiting = await report(pin(), store, host);
  expect(waiting.text).toContain("not approved");
  expect(waiting.text).toMatch(/reminders +20% +personal/);
  const session = new ConfigSession(pin(), store);
  await session.refresh(operator(true));
  const shown = await report(pin(), store, host);
  expect(shown.text).toContain(session.current?.revision ?? "missing");
  expect(shown.text).toMatch(/reminders +none \(empty table\) +project/);
  expect(shown.text + waiting.text).not.toContain("PRIVATE");
  expect(existsSync(t.at("state"))).toBe(false);
  t.write(personal, "bad=");
  expect((await report(pin(), store, host)).ok).toBe(false);
});
test("personal state is private, one approval per path, and never in a project", () => {
  const state = personalState(stateHome(host), host);
  expect(state.approved("/a")).toBeUndefined();
  const digest = "a".repeat(64);
  state.approve("/a", digest);
  expect([state.approved("/a"), state.approved("/b")]).toEqual([
    digest,
    undefined,
  ]);
  state.approve("/a", "b".repeat(64));
  expect(state.approved("/a")).toBe("b".repeat(64));
  expect(readdirSync(t.at("state/pi-hand/approvals"))).toHaveLength(1);
  expect([state.claim("x"), state.claim("x"), state.claim("y")]).toEqual([
    "new",
    "existing",
    "new",
  ]);
  const inside = personalState(t.at("repo/state/pi-hand"), host);
  expect(() => inside.approve("/a", digest)).toThrow("in a project");
  expect(inside.claim("z")).toBe("failed");
  expect(existsSync(t.at("repo/state/pi-hand"))).toBe(false);
  // Keeping the whole home directory in Git is not the same as a project.
  t.dir("home/.git");
  const dotfiles = personalState(t.at("home/.local/state/pi-hand"), host);
  expect(dotfiles.claim("x")).toBe("new");
});
