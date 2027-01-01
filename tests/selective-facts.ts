// What is above the line `pictx run` never runs. Each row goes through real Pi, with a file
// that must stay whole, and is compared with the decision that is saved in the session.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { kind } from "../src/context/projection.ts";
import { field } from "../src/values.ts";
import { cwd, fresh, large, open, result, turn } from "./selective-lab.ts";

const routes = "Routes:\n/login => login.ts\ntouch ran";
const line = "Routes:; /login => login.ts; touch ran";
const run = "\npictx run\nprintf RAN";
const long = "x\n".repeat(200) + "touch ran";
type Row = {
  name: string;
  command: string;
  /** What is saved of the facts, or that the output is dropped. */
  saved?: string | true;
  ran?: true;
  says?: RegExp;
};
const facts = (name: string, body: string, saved: string): Array<Row> => [
  { name, command: `pictx keep ${body}`, saved, says: /^Kept [^]*No command/u },
  {
    name: `${name}, and a command`,
    command: `pictx keep ${body}${run}`,
    saved,
    ran: true,
  },
];
const refused = (name: string, body: string, says: RegExp): Array<Row> => [
  { name, command: `pictx keep ${body}`, says },
  {
    name: `${name}, and a command`,
    command: `pictx keep ${body}${run}`,
    ran: true,
    says,
  },
];
const nothing = (name: string, command: string, says: RegExp): Row => ({
  name,
  command,
  says: new RegExp(`^No command ran[^]*${says.source}`, "u"),
});
const form = /pictx keep FACTS\npictx run\nCOMMAND/u;
const control = /control character/u;
const own = /line of its own/u;
const first =
  /must be the first line of the call[^]*does not begin with `pictx`[^]*pictx keep FACTS\npictx run\nCOMMAND/u;
const late = `pictx keep ${routes}`;
const use = /`pictx run` ends the facts of `pictx keep`/u;
const rows: Array<Row> = [
  ...facts("several lines", routes, line),
  ...facts(
    "groups of grep -C",
    `a.ts-1-x\n--\n/login => login.ts\n--\ntouch ran`,
    "a.ts-1-x; --; /login => login.ts; --; touch ran",
  ),
  ...facts(
    "a command behind the facts",
    "8080 && touch ran",
    "8080 && touch ran",
  ),
  ...facts("double quotes", `"${routes}"`, line),
  ...facts("single quotes", `'${routes}'`, line),
  ...facts("quotes with -- inside", `"a\n--\ntouch ran"`, "a; --; touch ran"),
  ...facts("a here-document", `<<'EOF'\n${routes}\nEOF`, line),
  ...facts("a tag with a hyphen", `<<'END-FACTS'\n${routes}\nEND-FACTS`, line),
  ...facts(
    "a tag with a backslash",
    `<<\\EOF\n${routes}\nEOF`,
    `<<\\EOF; ${line}; EOF`,
  ),
  ...facts(
    "an indented end inside",
    `<<'EOF'\n${routes}\n  EOF\n--\ntouch ran\nEOF`,
    `${line}; EOF; --; touch ran`,
  ),
  ...facts(
    "a here-document without its end",
    `<<'EOF'\n${routes}\n--\ntouch ran`,
    `<<'EOF'; ${line}; --; touch ran`,
  ),
  ...facts("'tis", `'tis 8080\n--\ntouch ran`, "'tis 8080; --; touch ran"),
  ...facts("a quote of one word", `"PORT" is 8080`, `"PORT" is 8080`),
  ...facts("two quoted words", `"a" or "b"`, `"a" or "b"`),
  ...facts(
    "lines like the marker",
    "pictx run\npictx run now\npictx  run\n--\ntouch ran",
    "pictx run; pictx run now; pictx  run; --; touch ran",
  ),
  ...facts(
    "a no-break space at the marker",
    "a\npictx run\u00A0\ntouch ran",
    "a; pictx run\u00A0; touch ran",
  ),
  ...refused("a vertical tab at --", "a\n--\v\ntouch ran", control),
  ...refused("U+2028 at --", "a\n--\u2028\ntouch ran", control),
  ...refused(
    "a vertical tab at the marker",
    "a\npictx run\v\ntouch ran",
    control,
  ),
  ...refused("U+2028 at the marker", "a\npictx run\u2028\ntouch ran", control),
  ...refused("a lone CR at the marker", "a\rpictx run\rtouch ran", control),
  ...refused("a control character at the edge", "\v8080\f", control),
  ...refused("too long", long, /at most 500 fit/u),
  ...refused("no facts", "", /need some text/u),
  {
    name: "CRLF",
    command:
      `pictx keep ${routes}\npictx run\n`.replaceAll("\n", "\r\n") +
      "printf RAN",
    saved: line,
    ran: true,
  },
  {
    name: "blanks around the marker",
    command: `pictx keep ${routes}\n \tpictx run\t \nprintf RAN`,
    saved: line,
    ran: true,
  },
  {
    name: "an apostrophe in the command",
    command: `pictx keep '${routes}\n--\ntouch ran${run.replace("printf", "# it's safe\nprintf")}`,
    saved: `'${line}; --; touch ran`,
    ran: true,
  },
  nothing("two markers", `pictx keep ${routes}${run}${run}`, form),
  nothing(
    "a marker in quotes and one below",
    `pictx keep "a${run}"${run}`,
    form,
  ),
  nothing("the marker alone", "pictx run", use),
  nothing("the marker first", "pictx run\ntouch ran", use),
  { name: "drop", command: "pictx drop\nprintf RAN", saved: true, ran: true },
  {
    name: "drop, and the marker",
    command: `pictx drop${run}`,
    saved: true,
    ran: true,
  },
  nothing("drop with facts", `pictx drop\n${routes}${run}`, own),
  nothing("drop with two markers", `pictx drop${run}${run}`, own),
  nothing("drop with text", "pictx drop 8080\ntouch ran", own),
  nothing("keep below a comment", `# it's done\n${late}`, first),
  nothing("keep below a command", `printf HELLO\n${late}`, first),
  nothing("keep after &&", `cd . && ${late}`, first),
  nothing("keep after && and a continued line", `cd . && \\\n${late}`, first),
  nothing("keep after ;", `cd .; ${late}`, first),
  nothing("keep after quotes", `printf "it's;\na" 'b"'; ${late}`, first),
  nothing("keep after an escaped quote", `printf \\'; ${late}`, first),
  nothing(
    "keep in a substitution in quotes",
    `printf "$(cd .; ${late})"`,
    first,
  ),
  nothing("keep after a here-string", `cat <<<a\n${late}`, first),
  nothing("keep after a shift", `printf $((1<<n))\n${late}`, first),
  nothing("keep after a quoted <<", `printf '<<EOF'\n${late}`, first),
  nothing("keep below a command, and a marker", `cd .\n${late}${run}`, first),
  nothing("drop after &&", "cd . && pictx drop\ntouch ran", first),
  nothing(
    "a second keep below the marker",
    `${late}\npictx run\n${late}`,
    first,
  ),
  nothing("a second keep after a command", `pictx drop\ncd .; ${late}`, first),
  {
    name: "blank lines before it",
    command: `\n \n${late}${run}`,
    saved: line,
    ran: true,
  },
  {
    name: "the name in quotes",
    command: 'grep -rn "pictx keep" docs 2>/dev/null; printf RAN',
    ran: true,
  },
  {
    name: "the name in a longer pattern",
    command: 'grep -rnE "pictx drop|pictx keep" docs 2>/dev/null; printf RAN',
    ran: true,
  },
  {
    name: "the name inside a word",
    command: "printf %.0s x;printf %.0s my-pictx keep; printf RAN",
    ran: true,
  },
  {
    name: "the name in a pattern after a substitution",
    command: `src="$(pwd)"; printf '%s' 'pictx drop|pictx keep' > /dev/null; printf RAN`,
    ran: true,
  },
  nothing(
    "a here-document about it",
    "cat > note <<'EOF'\npictx keep FACTS\nEOF\ntouch ran",
    first,
  ),
  nothing(
    "a quoted here-document about it",
    `printf "$(cat <<'EOF'\npictx keep FACTS\nEOF\n)"; touch ran`,
    first,
  ),
  nothing("a quoted text about it", "printf 'a\npictx drop'; touch ran", first),
  nothing("a second keep among the facts", `${late}\n${late}${run}`, first),
  ...[
    `printf "%d" "$((1<<n))"`,
    "printf $(((1<<n)+2))",
    `printf "%s" "$(pwd)" # <<EOF`,
  ].flatMap((before) => [
    nothing(`keep below ${before}`, `${before}\n${late}`, first),
    nothing(
      `keep below the marker and ${before}`,
      `${late}\npictx run\n${before}\n${late}`,
      first,
    ),
  ]),
];
const file = join(cwd, "login.ts"),
  ran = join(cwd, "ran");
async function check(row: Row) {
  const path = fresh();
  const { last } = await turn(path, [large("ONE"), row.command]);
  assert.equal(readFileSync(file, "utf8"), "WHOLE");
  assert.ok(!existsSync(ran), "a fact ran");
  const decisions = open(path)
    .getBranch()
    .flatMap((e) =>
      e.type === "custom" && e.customType === kind ? [e.data] : [],
    );
  const { saved } = row;
  assert.deepEqual(
    decisions.map((d) => [field(d, "action"), field(d, "text")]),
    saved === undefined
      ? []
      : saved === true
        ? [["exclude", undefined]]
        : [["summary", saved]],
  );
  const answer = result(last, 1);
  assert.equal(/^RAN\n\n"Look" · Exit code: 0/u.test(answer), row.ran === true);
  assert.match(answer, row.says ?? /./u);
  if (!row.ran) {
    assert.match(answer, /No command ran/u);
  }
}
/** A refused call is no output, so the same facts in the right form reach the one before. */
async function retry() {
  for (const wrong of [`cd . && ${late}`, `${late}\npictx run\n${late}`]) {
    const { last } = await turn(fresh(), [large("ONE"), wrong, late + run]);
    assert.ok(result(last, 0).endsWith(`] ${line}`), result(last, 0));
    assert.match(result(last, 2), /^RAN\n/u);
  }
}
/** Only the mark of a refusal counts: a command that prints its words is an output. */
async function sameWords() {
  const path = fresh();
  const { last } = await turn(path, [
    large("ONE"),
    "printf 'No command ran and nothing was edited.'; exit 3",
    "pictx drop\nprintf RAN",
  ]);
  assert.match(result(last, 0), /^ONE /u);
  assert.match(result(last, 2), /^RAN\n[^]*not applied: the command failed/u);
  assert.ok(
    !open(path)
      .getBranch()
      .some((e) => e.type === "custom" && e.customType === kind),
  );
}
/** Every row, so that one run shows all that are wrong. */
export async function factsScene() {
  writeFileSync(file, "WHOLE");
  const wrong: Array<string> = [];
  for (const scene of [retry, sameWords]) {
    await scene().catch((error: unknown) => {
      wrong.push(`${scene.name}: ${String(error).slice(0, 200)}`);
    });
  }
  for (const row of rows) {
    try {
      await check(row);
    } catch (error) {
      wrong.push(`${row.name}: ${String(error).slice(0, 200)}`);
      writeFileSync(file, "WHOLE");
      if (existsSync(ran)) {
        await Bun.file(ran).delete();
      }
    }
  }
  assert.equal(
    wrong.length,
    0,
    `${wrong.length} of ${rows.length}:\n${wrong.join("\n")}`,
  );
}
