// @ts-check
/**
 * Says which forwarded reads the board thread was late for (HEY-660): one line for a read that took over {@link LATE_READ_MS}, and for one whose caller left before the answer, which the recorded times do not hold.
 */
import { levelLine } from "../../lib/text/level-line.ts";
import type { EndingResponse, WatchedRead } from "./late-reads.types.ts";

/** A forwarded read that takes longer than this, in ms, is said. */
export const LATE_READ_MS = 2000;

/**
 * Watches the request of `response` until it ends, and says it once when it was late or its caller left.
 * @param response the response the read is answered on
 * @param read the read that is watched
 * @param read.name what the read is timed as
 * @param read.since when it arrived
 * @param read.now the clock
 * @param read.err where the line is said
 */
export function watchLateRead(response: EndingResponse, { name, since, now = () => performance.now(), err: say = (line) => process.stderr.write(line) }: WatchedRead): void {
  response.once("close", () => {
    const ms = Math.round(now() - since);
    const what = whatHappened(response, ms);
    if (what !== null) say(`${levelLine(`ticket:serve: the forwarded read of ${name} ${what}`, "info")}\n`);
  });
}

/** What is said of the read of `response`, which ended after `ms`; null for one answered in time. PURE. */
function whatHappened(response: EndingResponse, ms: number): string | null {
  if (!response.writableFinished) return `was left by its caller after ${ms} ms, before the answer`;
  return ms > LATE_READ_MS ? `was answered after ${ms} ms` : null;
}
