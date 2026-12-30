/** How often the thread is given back while something is done. */
import type { Work } from "./door.test.types.ts";

/** How many turns of the event loop run while `work` is done. Work that holds the thread from its start to its end gives 0. */
export async function turnsDuring(work: Work): Promise<number> {
  let turns = 0;
  let isDone = false;
  const tick = () => {
    turns += 1;
    if (!isDone) setImmediate(tick);
  };
  setImmediate(tick);
  await work();
  isDone = true;
  return turns;
}
