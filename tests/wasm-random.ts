// The same pseudo-random choices on every run.
let seed = 20_261_228;
export function random(n: number) {
  seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
}
export const pick = (from: ReadonlyArray<string>) =>
  from[random(from.length)] ?? "";
export const several = (from: ReadonlyArray<string>, most: number) =>
  Array.from({ length: random(most + 1) }, () => pick(from)).join("");
