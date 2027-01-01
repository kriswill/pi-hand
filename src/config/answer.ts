// What `config show`, `get`, `set` and `unset` do. Only the last two write, and only the
// user's own file or the one they named.
import { byHand } from "./by-hand.ts";
import { change } from "./change.ts";
import { ConfigProblem } from "./file.ts";
import type { Kind } from "./file.ts";
import { literal } from "./edit.ts";
import { setting, stored } from "./names.ts";
import type { Name, Order } from "./names.ts";
import { printable, resolvePin } from "./resolve.ts";
import type { Access } from "./resolve.ts";
import { clientSettings, merge, parseSettings } from "./schema.ts";
import { report } from "./show.ts";
import type { Files } from "./source.ts";

/** The value that applies in this folder. */
async function applies(name: Name, files: Files, access: Access) {
  const { layers, problem } = await resolvePin(files, access);
  const { config, origins } = merge(layers);
  const client = clientSettings(layers);
  if (name === "guide" || name === "introduction") {
    return { problem, text: config[name], origin: origins[name] };
  }
  if (name === "reminders") {
    const rows = Array.from(config.reminders, (row) => row.join(" "));
    return { problem, text: rows.join("\n"), origin: origins.reminders };
  }
  const { value, origin } = client[name];
  const text = typeof value === "string" ? value : value ? "on" : "off";
  return { problem, text, origin };
}
/** What `ph strategy` prints: the one in use, where it comes from, and both. */
async function strategies(files: Files, access: Access) {
  const { problem, text, origin } = await applies("strategy", files, access);
  if (problem) {
    throw Error(problem);
  }
  const both = {
    passive: "The model tidies up between tasks, if it thinks that it pays.",
    selective:
      "The model sees the size of a large output and can shorten or drop it at once.",
  };
  return [
    `strategy: ${text} (${origin})`,
    ...Object.entries(both).map(
      ([name, about]) =>
        `${name === text ? "*" : " "} ${name.padEnd(10)} ${about}`,
    ),
  ].join("\n");
}
function target(files: Files): { path: string; kind: Kind } {
  const path = "explicit" in files ? files.explicit : files.personal;
  if (!path) {
    throw Error("There is no absolute user directory for a settings file.");
  }
  if ("explicit" in files && files.project) {
    throw Error(
      `${printable(path)} is a project’s file. Only an editor changes it.`,
    );
  }
  return { path, kind: "explicit" in files ? "selected" : "personal" };
}
export async function answer(order: Order, files: Files, access: Access) {
  if (order.verb === "show") {
    return report(files, access);
  }
  if (order.verb === "strategy") {
    return { text: await strategies(files, access), ok: true };
  }
  const { verb, name } = order;
  if (verb === "get") {
    const { problem, text } = await applies(name, files, access);
    if (problem) {
      throw Error(problem);
    }
    return { text, ok: true };
  }
  return { text: await changed(order, files, access), ok: true };
}
/** A value that no file can have has nothing to do with this one. */
async function valid(name: Name, value: string | boolean) {
  try {
    await parseSettings(
      `[${setting(name).table}]\n${name} = ${literal(value)}`,
    );
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    throw Error(`Nothing was changed: ${why}.`, { cause: error });
  }
}
async function changed(
  order: Extract<Order, { name: Name }>,
  files: Files,
  access: Access,
) {
  const { name } = order;
  const { path, kind } = target(files);
  const shown = printable(path);
  if (name === "reminders") {
    throw Error(
      `Reminders are a table. Change [pictx.reminders] in an editor: ${shown}`,
    );
  }
  const value = order.verb === "set" ? stored(name, order.value) : undefined;
  if (value !== undefined) {
    await valid(name, value);
  }
  const key = [setting(name).table, name] as const;
  let done: boolean;
  try {
    done = await change(path, kind, key, value);
  } catch (error) {
    if (!ConfigProblem.is(error)) {
      throw error;
    }
    throw Error(
      `${shown}: ${error.message}. Nothing was changed.\n${await byHand(path, key, value)}`,
      { cause: error },
    );
  }
  const { problem, text, origin } = await applies(name, files, access);
  const lines = [said(order, done, shown)];
  if (problem) {
    lines.push(`A start here would stop: ${problem}`);
  } else if (origin === "project") {
    lines.push(`In this folder the project’s file wins: ${text}`);
  } else if (order.verb === "unset") {
    lines.push(`The value is ${text} (${origin}).`);
  }
  return [...lines, ...(done ? [when(name)] : [])].join("\n");
}
function said(order: Order, done: boolean, file: string) {
  if (order.verb === "set") {
    const { name, value } = order;
    // As a later `config get` prints it.
    const is = setting(name).toggle
      ? stored(name, value)
        ? "on"
        : "off"
      : value.trim();
    return `${done ? "Changed" : "Already so in"} ${file}\n${name}: ${is}`;
  }
  const name = "name" in order ? order.name : "";
  return done
    ? `Changed ${file}\n${name}: no longer set`
    : `${name} is not set in ${file}`;
}
const when = (name: Name) =>
  setting(name).table === "client"
    ? "It applies from the next start."
    : "It applies from the next start, and in open sessions that use this file from your next message.";
