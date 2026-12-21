// Allow tall and portrait windows without raising the old pixel budgets.
export function guestHeight(columns: number) {
  return Math.min(160, Math.floor(14_000 / columns));
}
export function fitsCapture(width: number, height: number) {
  return (
    Number.isInteger(width) &&
    width >= 1 &&
    width <= 240 &&
    height >= 1 &&
    height <= 200 &&
    width * height <= 24_000
  );
}
