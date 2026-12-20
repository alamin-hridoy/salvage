import { utf8Length } from '../csv/limits';

/** Our own limit for what an action returns (04-ARCHITECTURE "Rovo actions"). Forge allows 5 MB. */
export const MAX_REPLY_BYTES = 8_000;

export const fits = (reply: unknown): boolean => utf8Length(JSON.stringify(reply)) <= MAX_REPLY_BYTES;

/** The reply with as many items from the start of a list as fit. `build(0)` has to fit. */
export function fitMost(total: number, build: (count: number) => unknown): string {
  let low = 0;
  let high = total;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(build(middle))) low = middle;
    else high = middle - 1;
  }
  return JSON.stringify(build(low));
}
