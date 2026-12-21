// Allow tall and portrait windows without raising the old pixel budgets.
export function guestHeight(columns: number) {
  return Math.min(160, Math.floor(14_000 / columns));
}
