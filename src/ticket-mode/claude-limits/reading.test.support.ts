// @ts-check
/** HEY-497: a status line's text, and a queue with running tickets, as the tests of Claude's allowance write them */
import type { Figures } from "./reading.test.support.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

/** A status line's text with the windows `fiveHour` and `week`, each given as its percentage used and its reset (epoch ms). */
export function statusText({ fiveHour, week }: Figures): string {
  return JSON.stringify({ rate_limits: { five_hour: windowOf(fiveHour), seven_day: windowOf(week) } });
}

const windowOf = (pair: Figures["week"]) => (pair === undefined ? undefined : { used_percentage: pair[0], resets_at: pair[1] / 1000 });

/** `queue` with a running entry for each of `keys`, a key written `batch:key` in that batch. */
export function queueOf(queue: Queue, keys: readonly string[]): Queue {
  const entries = keys.map((each) => {
    const [key, batch] = each.split(":").toReversed();
    return { ticket: { key: key! }, phase: "running", ...(batch === undefined ? {} : { batch }) } as unknown as Entry;
  });
  return { ...queue, entries };
}
