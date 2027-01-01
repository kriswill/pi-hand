/** What is wrong, and the part of it that is a command to type instead. */
export class Mistake extends Error {
  constructor(
    message: string,
    readonly suggested: string,
  ) {
    super(message);
  }
  static is(value: unknown): value is Mistake {
    return (
      typeof value === "object" &&
      value !== null &&
      Object.prototype.isPrototypeOf.call(this.prototype, value)
    );
  }
}
/** What the user typed, so that it can neither act on the terminal nor fill it. */
export function shown(typed: string) {
  const safe = Array.from(
    typed.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/gu, "?"),
  );
  return safe.length > 40 ? `${safe.slice(0, 39).join("")}…` : safe.join("");
}
