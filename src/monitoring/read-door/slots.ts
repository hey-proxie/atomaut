/** How many reads run at once: a further one waits its turn, and is told the door is busy when none comes in time. */
import type { Release, Slots } from "./slots.types.ts";

/** At most `most` holders at a time, each further one waiting up to `waitMs`. */
export function slotsOf(most: number, waitMs: number): Slots {
  let held = 0;
  const waiting: (() => void)[] = [];
  const release: Release = () => {
    const next = waiting.shift();
    if (next === undefined) held -= 1;
    else next();
  };
  return () => {
    if (held < most) {
      held += 1;
      return Promise.resolve(release);
    }
    return new Promise((resolve) => {
      const take = (): void => {
        clearTimeout(timer);
        resolve(release);
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(take), 1);
        resolve(null);
      }, waitMs);
      waiting.push(take);
    });
  };
}
