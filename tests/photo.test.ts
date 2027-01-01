import { expect, test } from "bun:test";
import { page, readFrame } from "../dev/frame.ts";
import { options } from "../dev/photo.ts";

const look = { fg: null, bg: null, marks: [] };
const answer = {
  cols: 5,
  rows: 2,
  cell: [10, 20],
  cells: [
    [
      { ...look, at: 0, text: ["<", "你", "", " "], bg: [1, 2, 3] },
      {
        ...look,
        at: 4,
        text: ["x"],
        fg: [9, 8, 7],
        marks: ["inverse", "bold"],
      },
    ],
    [{ ...look, at: 0, text: ["a", " ", " ", " ", " "], marks: ["hidden"] }],
  ],
  pictures: [
    {
      id: 7,
      col: 1,
      row: 1,
      width: 40,
      height: 20,
      source: [0, 20, 40, 20],
      file: [40, 40],
    },
  ],
  files: [{ id: 7, png: "QUJD" }],
};

test("a page shows cells, colours and part of a picture", () => {
  const html = page(readFrame(answer));
  expect(html).toContain("&lt;");
  // The ground of four cells, also under those without text.
  expect(html).toContain("width:40px;height:20px;background:rgb(1,2,3)");
  // A wide character has the room of two.
  expect(html).toMatch(/left:10px;top:0px;width:20px[^>]*>你</u);
  expect(html).toMatch(/background:rgb\(9,8,7\)/u);
  expect(html).toMatch(/color:rgb\(14,14,14\);font-weight:700[^>]*>x</u);
  expect(html).not.toContain(">a<");
  expect(html).toContain(
    '<div style="left:10px;top:20px;width:40px;height:20px"><img style="left:0px;top:-20px;width:40px;height:40px" src="data:image/png;base64,QUJD">',
  );
});

test("a frame that is not whole is refused", () => {
  expect(() => readFrame({ ...answer, cell: [10] })).toThrow("size of a cell");
  expect(() => readFrame({ ...answer, files: [{ id: 7 }] })).toThrow("a file");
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
    steps: [
      { do: "wait", text: "$", timeout: 15_000 },
      { do: "raw", text: "ls\r" },
      50,
    ],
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
