const omission = "\n[… omitted …]\n";

/** Budget in Unicode code points, including the marker. Input is already decoded. */
export function headTail(text: string, budget = 40_000): string {
  if (!Number.isSafeInteger(budget) || budget < 0) {
    throw new RangeError("Invalid text budget");
  }
  if (text.length <= budget) {
    return text;
  }

  // Count only far enough to prove overflow, even for a huge single line.
  let count = 0;
  for (const _ of text) {
    if (++count > budget) {
      break;
    }
  }
  if (count <= budget) {
    return text;
  }
  if (budget === 0) {
    return "";
  }

  // Use a compact marker if the full one would crowd out either end.
  const marker = budget >= omission.length + 2 ? omission : "…";
  const room = budget - marker.length;
  const head = Math.ceil(room / 2);
  const tail = room - head;
  // At most two UTF-16 units per point. Only split bounded edge windows.
  return (
    Array.from(text.slice(0, head * 2))
      .slice(0, head)
      .join("") +
    marker +
    (tail
      ? Array.from(text.slice(-tail * 2))
          .slice(-tail)
          .join("")
      : "")
  );
}
