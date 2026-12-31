/** Rings when the client wants to be called again. */
export function alarm(ring: () => void) {
  let timer: NodeJS.Timeout | undefined;
  let at = 0;
  function off() {
    clearTimeout(timer);
    timer = undefined;
  }
  return {
    off,
    /** An earlier bell stays: to call too soon costs little, and a new one each time would
     * never ring while Pi says something every moment. */
    set(wait: number | undefined) {
      if (wait === undefined) {
        return off();
      }
      const next = performance.now() + wait;
      if (timer && at <= next) {
        return;
      }
      off();
      at = next;
      timer = setTimeout(() => {
        timer = undefined;
        ring();
      }, wait);
    },
    /** Whether other work has kept it from ringing. */
    late: () => timer !== undefined && performance.now() > at + 10,
  };
}
