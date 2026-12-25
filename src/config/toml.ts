// The one place that reads TOML. Bun brings a parser; Node loads smol-toml when
// it first has a file to read. Ask what the runtime can do, not how it was
// installed. A parse error is final: never ask the other parser.
import { isRecord } from "../values.ts";
import { ConfigProblem } from "./file.ts";

export type Parser = (text: string) => object;
function builtin(): Parser | undefined {
  const toml = typeof Bun === "undefined" ? undefined : Bun.TOML;
  return typeof toml?.parse === "function"
    ? (text) => toml.parse(text)
    : undefined;
}
export async function smol(): Promise<Parser> {
  try {
    const { parse } = await import("smol-toml");
    return (text) => parse(text);
  } catch {
    throw new ConfigProblem(
      "cannot be read: smol-toml is missing; reinstall pi-hand",
    );
  }
}
// smol-toml's tables have no prototype, Bun's are ordinary objects. Make them
// the same as deep as the settings go: the file, [pictx], [pictx.reminders].
function plain(table: object, depth = 2): object {
  if (Object.getPrototypeOf(table) !== null) {
    return table;
  }
  return Object.fromEntries(
    Object.entries(table).map(([key, item]: [string, unknown]) => [
      key,
      depth && isRecord(item) ? plain(item, depth - 1) : item,
    ]),
  );
}
export async function readToml(text: string, parser?: Parser) {
  const parse = parser ?? builtin() ?? (await smol());
  try {
    return plain(parse(text));
  } catch {
    // Parser messages can quote the file.
    throw new ConfigProblem("is not valid TOML");
  }
}
