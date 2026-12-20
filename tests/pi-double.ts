// Only model the Pi members used by the test; fail on new dependencies rather
// than quietly returning undefined. Handlers often consume narrower test events.
type Member<T> = T extends (...args: Array<never>) => void
  ? (...args: Array<never>) => void | object | number | string | boolean | null
  : T extends object
    ? Members<T>
    : T;
type Members<T> = { [K in keyof T]?: Member<T[K]> };
export function piDouble<T extends object>(members: Members<T>): T;
export function piDouble(members: object) {
  return new Proxy(members, {
    get(target, key) {
      if (!Object.hasOwn(target, key)) {
        // JSON.stringify probes even plain message objects for a custom serializer.
        if (key === "toJSON") {
          return undefined;
        }
        throw Error(`Missing Pi fixture member: ${String(key)}`);
      }
      const descriptor = Object.getOwnPropertyDescriptor(target, key);
      const value: unknown = descriptor?.value;
      return value;
    },
  });
}
