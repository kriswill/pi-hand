import { expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import { backgrounds, pictures, pictureTerminal } from "../dev/ghostty.ts";
import { options, page } from "../dev/photo.ts";

const cell = { width: 10, height: 20 };
const open = () => pictureTerminal({ cols: 20, rows: 6 }, cell, () => {});
const write = (terminal: ReturnType<typeof open>, text: string) =>
  terminal.vtWrite(Buffer.from(text));

test("Ghostty places pictures of each format, cuts them and forgets them", () => {
  using terminal = open();
  const send = (id: number, format: number, channels: number) => {
    const pixels = deflateSync(Buffer.alloc(40 * 40 * channels, 200));
    write(
      terminal,
      `\u001b_Ga=t,f=${format},s=40,v=40,o=z,q=2,i=${id};${pixels.toString("base64")}\u001b\\`,
    );
  };
  send(1, 24, 3);
  send(2, 32, 4);
  write(terminal, "\u001b[2;3H\u001b_Ga=p,q=2,i=1,p=1,C=1\u001b\\");
  write(
    terminal,
    "\u001b[4;6H\u001b_Ga=p,q=2,i=2,p=1,C=1,x=0,y=20,w=40,h=20,c=4,r=1\u001b\\",
  );
  const [first, second] = pictures(terminal).toSorted((a, b) => a.id - b.id);
  expect(first).toMatchObject({ id: 1, column: 2, row: 1, width: 40 });
  expect(second).toMatchObject({
    id: 2,
    column: 5,
    row: 3,
    width: 40,
    height: 20,
    source: { x: 0, y: 20, width: 40, height: 20 },
  });
  // And a PNG, which the library cannot read by itself.
  const png = Buffer.from(first?.file.png ?? []).toString("base64");
  write(terminal, `\u001b_Ga=T,f=100,q=2,i=3;${png}\u001b\\`);
  expect(
    pictures(terminal)
      .map(({ id }) => id)
      .toSorted((a, b) => a - b),
  ).toEqual([1, 2, 3]);
  expect(page(terminal).match(/<img /gu)).toHaveLength(3);
  write(terminal, "\u001b_Ga=d,d=A,q=2\u001b\\");
  expect(pictures(terminal)).toEqual([]);
});

test("a page shows cells without text and escapes what a program prints", () => {
  using terminal = open();
  write(terminal, "\u001b[48;2;1;2;3mhi\u001b[K\u001b[0m\r\n<img src=x>");
  const [first = [], second = []] = backgrounds(terminal);
  expect(first).toEqual(Array.from({ length: 20 }, () => [1, 2, 3]));
  expect(second.every((color) => color === undefined)).toBe(true);
  const html = page(terminal);
  expect(html).not.toContain("<img");
  expect(html).toContain("&lt;");
});

test("the steps of a photo keep their order", () => {
  expect(
    options(
      [
        "shot.png",
        "--size",
        "80x24",
        "--wait",
        "$",
        "--keys",
        String.raw`ls\r`,
      ].concat(["--sleep", "50", "--", "sh", "-c", "x -- y"]),
    ),
  ).toMatchObject({
    command: ["sh", "-c", "x -- y"],
    size: { cols: 80, rows: 24 },
    steps: [{ wait: "$" }, { keys: "ls\r" }, { sleep: 50 }],
  });
  for (const wrong of [
    ["shot.png"],
    ["shot.png", "--"],
    ["--", "ls"],
    ["shot.png", "--size", "0x9", "--", "ls"],
    ["shot.png", "--sleep", "long", "--", "ls"],
  ]) {
    expect(() => options(wrong)).toThrow("usage");
  }
});
