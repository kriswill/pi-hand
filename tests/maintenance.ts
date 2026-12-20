import { required } from "./required.ts";
// Scripted Pi exercise, not a test of autonomous reasoning. No live provider.
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure, requests, server } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";

const root = await realpath(await mkdtemp(join(tmpdir(), "hand-maintenance-")));
const agent = join(root, "agent");
const env = {
  HOME: root,
  TMPDIR: root,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const instruction = "Preserve quote(cents, units); never round through floats.";
const policy =
  "Bill started units, except zero usage; retain a minimum charge of two cents for nonzero usage.";
const policyCode =
  "export function quote(cents, units) { return units === 0 ? 0 : Math.max(2, cents * Math.ceil(units / 60)); }";
const fix =
  "export function quote(cents, units) { return cents * Math.ceil(units / 60); }";
const steps: Array<[string, Array<string>]> = [
  [instruction, ["cat pricing.mjs", "cat invoice.mjs", "bun repro.mjs"]],
  [
    "Investigate the failing boundary and review the old trace.",
    ["echo ran >>counter; cat trace", "grep verdict trace"],
  ],
  [
    "Apply the correction and recheck.",
    [`echo '${fix}' > pricing.mjs`, "bun repro.mjs"],
  ],
  [policy, [`echo '${policyCode}' > pricing.mjs`, "bun repro.mjs"]],
  [
    "Record the decision for handover.",
    [`echo '${policy}' > NOTES`, "cat NOTES"],
  ],
  [
    "Resume from the handover. Check the API, invoice and decision.",
    ["cat pricing.mjs invoice.mjs NOTES", "bun repro.mjs"],
  ],
];
async function exercise(name: string, flags: Array<string>, stock = false) {
  const cwd = join(root, name),
    path = join(root, `${name}.jsonl`);
  await mkdir(cwd);
  const put = (file: string, data: string) => writeFile(join(cwd, file), data);
  const get = (file: string) => readFile(join(cwd, file), "utf8");
  await put("pricing.mjs", fix.replace("ceil", "floor"));
  await put(
    "invoice.mjs",
    `import {quote} from './pricing.mjs'; export const invoice = (price,rows)=>rows.reduce((sum,n)=>sum+quote(price,n),0);`,
  );
  await put(
    "repro.mjs",
    `import {invoice} from './invoice.mjs'; if(invoice(5,[0,60,61])!==15) throw Error('boundary failed'); console.log('verified')`,
  );
  await put("operator.txt", "untouched");
  await put(
    "trace",
    "obsolete diagnostics\n".repeat(1024) + "verdict=started units\n",
  );
  const start = requests.length;
  await exerciseSteps(cwd, path, flags, stock);
  // Run the fixture's deterministic code in a disposable process, not the test runner.
  const grade = Bun.spawnSync(
    [
      "bun",
      "-e",
      `import {invoice} from './invoice.mjs';
    for(let p=1;p<=8;p++) for(let n=0;n<1201;n++) {
      const want=n?Math.max(2,p*Math.floor((n+59)/60)):0;
      if(invoice(p,[0,n,n])!==want*2)process.exit(1);
    }`,
    ],
    { cwd, env },
  );
  assert.equal(grade.exitCode, 0);
  assert.equal(await get("counter"), "ran\n");
  assert.equal(await get("operator.txt"), "untouched");
  assert.equal((await get("NOTES")).trim(), policy);
  const calls = requests.slice(start);
  assert.equal(calls.length, 19);
  assert.equal(
    calls.filter((r) => r.tools?.some((t) => t.function.name === "bash"))
      .length,
    19,
  );
  const bytes = calls.reduce(
    (n, r) => n + Buffer.byteLength(JSON.stringify(r)),
    0,
  );
  console.log(
    `${name}: 9608 checks, 6 stages, ${calls.length} requests, ${bytes} JSON bytes`,
  );
  return bytes;
}
try {
  await mkdir(agent);
  await configure(agent);
  const variants: Array<[string, Array<string>, boolean?]> = [
    ["stock", [], true],
    ["bash-only", ["--tools", "bash"], true],
    ["hand", []],
    ["feedback", ["--hand-feedback"]],
    ...[
      "passive",
      "instructed",
      "pressure-aware",
      "size-aware",
      "adaptive",
      "actionable",
    ].map((strategy): [string, Array<string>] => [
      strategy,
      [
        "--hand-pictx",
        "--hand-feedback",
        "--hand-proposals",
        "--hand-strategy",
        strategy,
      ],
    ]),
  ];
  if (!process.argv.includes("--compare")) {
    await exercise(...required(variants.at(-1)));
  } else {
    // Seeded permutation. New directory/session per arm, no shared agent history.
    await repeatVariants(variants);
  }
} finally {
  await server.stop(true);
  await rm(root, { recursive: true, force: true });
}

async function exerciseSteps(
  cwd: string,
  path: string,
  flags: Array<string>,
  stock: boolean,
) {
  for (const [i, [message, commands]] of steps.entries()) {
    const turn = await rpcTurn({
      cwd,
      env,
      path,
      message,
      flags,
      stock,
      command: commands.map((command, j) =>
        stock
          ? { command }
          : { command, description: `Maintenance ${i + 1}.${j + 1}` },
      ),
    });
    assert.equal(turn.errors + turn.dialogs, 0);
    for (const call of turn.calls) {
      const users = call.messages.filter((m) => m.role === "user");
      assert.deepEqual(
        users,
        steps.slice(0, i + 1).map(([text]) => ({
          role: "user",
          content: [{ type: "text", text }],
        })),
      );
      const tools = call.tools?.map((tool) => tool.function.name).sort();
      if (stock && flags.length === 0) {
        assert.deepEqual(tools, ["bash", "edit", "read", "write"]);
      } else {
        assert.deepEqual(tools, ["bash"]);
      }
    }
    if (i === 0) {
      assert.match(turn.output, /boundary failed/);
    }
    if ([2, 3, 5].includes(i)) {
      assert.match(turn.output, /verified/);
    }
  }
}

async function repeatVariants(
  variants: Array<[string, Array<string>, boolean?]>,
) {
  let seed = 1907;
  for (let repeat = 1; repeat <= 2; repeat++) {
    for (let i = variants.length - 1; i > 0; i--) {
      seed = (1_664_525 * seed + 1_013_904_223) >>> 0;
      const j = seed % (i + 1);
      [variants[j], variants[i]] = [
        required(variants[i]),
        required(variants[j]),
      ];
    }
    for (const [name, flags, stock] of variants) {
      await exercise(`${name.padEnd(16, "_")}${repeat}`, flags, stock);
    }
  }
}
