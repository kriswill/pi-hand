// What Tab offers after `config`, whose line can need more words than a launch would take.
import { expect, test } from "bun:test";
import { candidates } from "../tui/complete.ts";
import { Mistake, words } from "../tui/words.ts";

const offered = (line: string) => {
  const found = candidates(line.split(" "));
  return typeof found === "string"
    ? found
    : found.map(({ value }) => value).join(" ");
};
const table: Record<string, string> = {
  "config g": "show get set unset",
  "config get ":
    "guide introduction reminders wasm telemetry feedback edits strategy",
  "config set ": "guide introduction wasm telemetry feedback edits strategy",
  "config unset ": "guide introduction wasm telemetry feedback edits strategy",
  "config get edits ": "",
  "config set edits ": "auto confirm off",
  "config set edits c": "auto confirm off",
  "config set telemetry ": "on off",
  "config set wasm ": "on off",
  "config set guide ": "inline first-call off",
  "config set introduction ": "",
  "config set edits auto ": "",
  "config set nope ": "",
  "config set --config ": "files",
  "config set --config a.toml wasm ": "on off",
  "config set edits -": "--config",
  "config set --config=a edits -": "",
};
test("config offers its words, the settings and their values", () => {
  for (const [line, want] of Object.entries(table)) {
    expect([line, offered(line)]).toEqual([line, want]);
  }
});
function read(line: Array<string>) {
  try {
    return words(line, "ph");
  } catch (error) {
    expect(Mistake.is(error)).toBe(true);
    return undefined;
  }
}
test("what it offers can be typed, or says what is missing", () => {
  for (const verb of ["get", "set", "unset"]) {
    for (const name of offered(`config ${verb} `).split(" ")) {
      const values = offered(`config ${verb} ${name} `);
      for (const value of values ? values.split(" ") : [undefined]) {
        const line = ["config", verb, name, ...(value ? [value] : [])];
        // Only free text has nothing to offer.
        expect([line, read(line)]).toEqual([
          line,
          verb === "set" && !value ? undefined : line,
        ]);
      }
    }
  }
});
