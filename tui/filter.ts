import type { Item } from "./commands.ts";

export function filter(items: Array<Item>, text: string) {
  const q = text.toLowerCase();
  const terms = q.split(/\s+/);
  // Rows of its own keep their order, and "fork 1" is one thing to look for.
  if (items.some(({ row }) => row)) {
    return items.filter(({ name }) => name.toLowerCase().includes(q.trim()));
  }
  const ranked = items.map((item) => {
    const name = item.name.toLowerCase();
    let rank =
      name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : Infinity;
    if (item.search && !Number.isFinite(rank)) {
      const { aliases, models } = item.search;
      const direct = `${name} ${aliases}`;
      if (terms.every((t) => direct.includes(t))) {
        rank = 3;
      } else if (terms.every((t) => direct.includes(t) || models.includes(t))) {
        rank = 4;
      }
    }
    return { item, rank };
  });
  return ranked
    .filter((x) => Number.isFinite(x.rank))
    .sort((a, b) => a.rank - b.rank)
    .map((x) => x.item);
}
