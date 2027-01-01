// What `config set` and `unset` say about a file that they cannot change, such as the link
// that NixOS or Home Manager makes. Following it must not make the file invalid.
import { afterAll, expect, test } from "bun:test";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { answer } from "../src/config/answer.ts";
import { order } from "../src/config/names.ts";
import { memory, tree } from "./config-fixture.ts";

const t = tree();
afterAll(t.remove);
const replace = (name: string, value: string) =>
  `change the value that the file has for ${name} under client to this:\n${value}`;
const row = "telemetry = true";
const either =
  "if the file already has telemetry for client, change that to true. If it says something else about client, write telemetry = true beside it in the same way. If not, put these lines at the end:\n[client]";
// The file, the command, and how the advice ends.
const table: Array<[string, string, string]> = [
  [
    "[client]\ntelemetry = false\n",
    "set telemetry on",
    replace("telemetry", "true"),
  ],
  [
    "client.telemetry = false\n",
    "set telemetry on",
    replace("telemetry", "true"),
  ],
  [
    "client = { telemetry = false }\n",
    "set telemetry on",
    replace("telemetry", "true"),
  ],
  [
    '["client"]\n"edits" = """off"""\n',
    "set edits confirm",
    replace("edits", '"confirm"'),
  ],
  [
    "[client]\ntelemetry = 'on'\n",
    "set telemetry on",
    replace("telemetry", "true"),
  ],
  [
    "[client]\ntelemetry = true\n",
    "set telemetry on",
    "so there is nothing to do.",
  ],
  [
    "[client]\nwasm = true\n",
    "set telemetry on",
    `put this line below [client]:\n${row}`,
  ],
  [
    "client = { wasm = true }\n",
    "set telemetry on",
    `between the braces of client, with a comma between two entries:\n${row}`,
  ],
  [
    "client = {}\n",
    "set telemetry on",
    `put this between the braces of client:\n${row}`,
  ],
  // The tables are found by reading, but not by the scanner that edits.
  [
    '"c\\U0000006c" = 1\n[client]\nwasm = true\n',
    "set telemetry on",
    `${either}\n${row}`,
  ],
  [
    "client.wasm = true\n[pictx]\n",
    "set telemetry on",
    `starts with client. and a name:\nclient.${row}`,
  ],
  [
    "[pictx]\n",
    "set telemetry on",
    `at the end of the file:\n[client]\n${row}`,
  ],
  ["", "set guide off", 'at the end of the file:\n[pictx]\nguide = "off"'],
  [
    "client = 1\n",
    "set telemetry on",
    "client is not a table in this file. Correct that first.",
  ],
  ["broken =\n", "set telemetry on", `${either}\n${row}`],
  [
    "client.edits = 'off'\n",
    "unset edits",
    "take client.edits out of the file.",
  ],
  ["[client]\n", "unset edits", "so there is nothing to do."],
];
async function say(line: string) {
  const asked = order(["config", ...line.split(" ")], (typed) => typed);
  if (typeof asked === "string") {
    throw Error(asked);
  }
  return (await answer(asked, { personal: t.at("cfg/config.toml") }, memory()))
    .text;
}
test.skipIf(process.platform === "win32")(
  "the advice fits what the file has, and the file stays as it is",
  async () => {
    const target = t.write("store/config.toml", "");
    t.dir("cfg");
    symlinkSync(target, t.at("cfg/config.toml"));
    for (const [text, line, end] of table) {
      writeFileSync(target, text);
      const said = await say(line).catch(String);
      expect(said).toContain(
        "is a link; use a regular file. Nothing was changed.\n",
      );
      expect([text, said.slice(-end.length)]).toEqual([text, end]);
      expect(readFileSync(target, "utf8")).toBe(text);
    }
  },
);
