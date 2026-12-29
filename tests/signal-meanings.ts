// What the model must be told about each signal. Written out here, never taken
// from src/: a wrong number or a bare label must fail.
export const meanings: ReadonlyArray<readonly [string, RegExp]> = [
  [
    "until compact",
    /`until compact` estimates the tokens left before Pi compacts; it is not a target\./u,
  ],
  ["LARGE", /\bLARGE: an eligible result has 16 KiB or more\./u],
  ["REVIEW", /\bREVIEW: context reached 70%\./u],
  ["HIGH", /\bHIGH: 85%\./u],
  ["pressure pending", /\bpressure pending: pictx review is still due\./u],
];
