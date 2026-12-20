import { expect, test } from "bun:test";
import { drivePath, isolatedEnv, resumeCommand } from "../tui/platform.ts";
import { pastedImage } from "../tui/paste.ts";

test("Windows pasted images require explicit paths and retain Windows separators", () => {
  const paste = (value: string) =>
    pastedImage(`\u001b[200~${value}\u001b[201~`, true);
  const file = `C:\\Users\\Zoë\\My Picture.png`;
  expect(paste(`"${file}"`)?.path).toBe(file);
  expect(paste("./folder/file.png")?.path).toBe("./folder/file.png");
  for (const path of [
    "C:image.png",
    String.raw`\\share\pictures\a.png`,
    "C:/a:stream.png",
    String.raw`\\?\C:\a.png`,
    "/image foo.png",
  ]) {
    expect(paste(path)).toBeUndefined();
    expect(drivePath(path)).toBe(false);
  }
});

test("PowerShell resume hint quotes literal paths and omits ambiguous ones", () => {
  expect(resumeCommand("C:/app dir", `D:\\Δ\\O'Brien $test.jsonl`, true)).toBe(
    `& 'C:\\app dir\\pi-hand.ps1' --session 'D:\\Δ\\O''Brien $test.jsonl'`,
  );
  for (const file of ["D:/a\nb", "D:relative", "D:/a’b", "//srv/share"]) {
    expect(resumeCommand("C:/app", file, true)).toBeUndefined();
  }
  const env = isolatedEnv("C:/fixture", "C:/fixture/agent", true);
  expect(env.USERPROFILE).toBe("C:/fixture");
  expect(env.PI_CODING_AGENT_DIR).toBe("C:/fixture/agent");
  expect(env.PI_OFFLINE).toBe("1");
});

test("npm resume selects the installed Node launcher, not a source-tree shell script", () => {
  expect(resumeCommand("/opt/test dir", "/tmp/old.jsonl", false, true)).toBe(
    "node '/opt/test dir/bin/pi-hand.mjs' --session '/tmp/old.jsonl'",
  );
  expect(resumeCommand("C:/test dir", "D:/old.jsonl", true, true)).toBe(
    String.raw`node 'C:\test dir\bin\pi-hand.mjs' --session 'D:/old.jsonl'`,
  );
});
