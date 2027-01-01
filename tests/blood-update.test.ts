import { expect, test } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newer, parsePin, update } from "../scripts/blood-update.ts";

const hosts = {
  "aarch64-darwin": "macos-arm64",
  "x86_64-linux": "linux-x86_64",
  "x86_64-windows": "windows-x86_64",
};
const pinned = {
  version: "0.0.9",
  archives: Object.fromEntries(
    Object.entries(hosts).map(([system, host]) => [
      system,
      { host, sha256: "0".repeat(64) },
    ]),
  ),
};
function release(version: string, names = Object.values(hosts)) {
  const assets = names.map((host, i) => ({
    name: `blood-${version}-${host}.${host.startsWith("windows") ? "zip" : "tar.gz"}`,
    sha256: `${i + 1}`.repeat(64),
  }));
  return {
    assets: assets.map(({ name, sha256 }) => ({
      name,
      digest: `sha256:${sha256}`,
    })),
    sums: assets.map(({ name, sha256 }) => `${sha256}  ${name}\n`).join(""),
    tag_name: `v${version}`,
  };
}
async function run(
  { sums, ...body }: ReturnType<typeof release>,
  ...args: Array<string>
) {
  const root = mkdtempSync(join(tmpdir(), "hand-blood-"));
  const file = join(root, "blood-toolchain.json");
  const before = JSON.stringify(pinned);
  writeFileSync(file, before);
  let output = "";
  let code: number | undefined;
  try {
    code = await update(
      root,
      args,
      (url) =>
        Promise.resolve(
          url.endsWith("/SHA256SUMS.txt") ? sums : JSON.stringify(body),
        ),
      (text) => {
        output += text;
      },
    );
  } catch (error) {
    output = String(error);
  }
  const text = readFileSync(file, "utf8");
  const files = readdirSync(root);
  rmSync(root, { recursive: true });
  expect(files).toEqual(["blood-toolchain.json"]);
  return { code, output, changed: text !== before, pin: parsePin(text) };
}

test("compares version numbers, not text", () => {
  expect(newer("0.0.10", "0.0.9")).toBe(true);
  expect(newer("0.1.0", "0.0.99")).toBe(true);
  expect(newer("0.0.9", "0.0.9")).toBe(false);
  expect(newer("0.0.8", "0.0.9")).toBe(false);
  expect(() => newer("0.1.0-rc.1", "0.0.9")).toThrow("X.Y.Z");
});
test("pins the version and every platform's hash", async () => {
  const { code, pin } = await run(release("0.0.10"));
  expect(code).toBe(0);
  expect(pin).toEqual({
    version: "0.0.10",
    archives: {
      "aarch64-darwin": { host: "macos-arm64", sha256: "1".repeat(64) },
      "x86_64-linux": { host: "linux-x86_64", sha256: "2".repeat(64) },
      "x86_64-windows": { host: "windows-x86_64", sha256: "3".repeat(64) },
    },
  });
});
test("--check reports an update without changing the pin", async () => {
  const result = await run(release("0.0.10"), "--check");
  expect(result).toMatchObject({ code: 1, changed: false });
  expect(result.output).toContain("0.0.10 is available");
});
test("leaves a current pin alone and never downgrades", async () => {
  for (const version of ["0.0.9", "0.0.8"]) {
    expect(await run(release(version))).toMatchObject({
      code: 0,
      changed: false,
      output: "blood 0.0.9 is current\n",
    });
  }
});
test("refuses incomplete, conflicting or malformed releases", async () => {
  const good = release("0.0.10");
  const cases = [
    [release("0.0.10", ["macos-arm64"]), "has no blood-0.0.10-linux-x86_64"],
    [
      { ...good, sums: good.sums.replaceAll("2".repeat(64), "4".repeat(64)) },
      "disagree",
    ],
    [{ ...good, assets: [] }, "disagree"],
    [{ ...good, sums: "<html>" }, "Malformed"],
    [{ ...good, sums: good.sums + good.sums }, "Malformed"],
    [{ ...good, tag_name: "v../../x" }, "X.Y.Z"],
  ] as const;
  for (const [body, message] of cases) {
    const result = await run({ ...body, assets: [...body.assets] });
    expect(result).toMatchObject({ code: undefined, changed: false });
    expect(result.output).toMatch(new RegExp(message));
  }
});
test("refuses unknown arguments and offline checks", async () => {
  expect((await run(release("0.0.10"), "--force")).output).toContain("Unknown");
  expect((await run(release("0.0.10"), "--offline")).output).toContain(
    "offline",
  );
});
