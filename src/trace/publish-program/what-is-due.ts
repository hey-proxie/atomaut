/**
 * What a run must draw again: whether to publish at all, and which row pages still hold.
 *
 * THE TRIGGER IS A TIMER THAT ASKS A QUESTION, NOT A CALL IN THE GATE'S TICK. The tick is a model-free script that must stay short (#3566 is cutting it down), the pages take
 * minutes the first time, and a timer fires on the clock whether or not a session is awake. So `trace-publish.timer` runs this every ten minutes and this DECIDES: it reads the head of
 * `main` in every code repository the project declares (one REST call each), compares them with the heads it stamped at its last publication, and regenerates only when one moved
 * or the stamp is older than `--max-age-minutes` (the "at least hourly otherwise"). A run that finds neither does nothing and says so, which is what keeps a ten-minute clock from
 * being a regeneration loop. A merge reaches the pages within one tick; a head that moved is any merge, because `main` is only reached by merging.
 */
import { join } from "node:path";

import { MS_PER_DAY, MS_PER_MINUTE } from "../trace-time.ts";
import { written } from "./page-files.ts";
import type { PageHoldsInput, WhyRunInput } from "./what-is-due.types.ts";

/** The least time between two publications that a moved head starts (A11-514): see `whyRun`. */
export const MIN_GAP_MS = 60 * MS_PER_MINUTE;
/** How long a row's page is trusted on its issue's `updated_at` alone: what the stamp cannot see (the local store, the sliding seven-day window `trace` is given) is bounded by redrawing a day later. */
export const ROW_PAGE_MAX_AGE_MS = MS_PER_DAY;

/**
 * Whether the page already in `out` still says what a fresh render would: the SAME input as when it was drawn, drawn under a day ago, and on disk and not empty. Every doubt is a render.
 *
 * @param options the page's inputs
 * @param options.wanted the row the page is of, and the input it was drawn from (`null` when unknown)
 * @param options.wanted.row the row the page is of
 * @param options.wanted.input the input the page was drawn from, or `null` when unknown
 * @param options.stamp the stamp of the last complete publication
 * @param options.out the directory the pages are in
 * @param options.now the time of the run
 */
export function pageStillHolds({ wanted: { row, input }, stamp, out, now }: PageHoldsInput) {
  const drawn = stamp?.rows[row];
  return input !== null && drawn !== undefined && drawn.input === input && drawn.at <= now && now < drawn.at + ROW_PAGE_MAX_AGE_MS && written(join(out, `row-${row}.html`));
}

/**
 * WHY a run must regenerate, or `null` when it must not. A moved head names the repository, so a log line says which merge started it.
 * A MOVED HEAD WAITS OUT `minGapMs` SINCE THE LAST PUBLICATION (A11-514). A regeneration then re-read the whole trace store (1.6 GB on 2026-12-05; it reads what a page prints since HEY-565), and with nine repositories merging all day
 * it ran 470 times in one day. The pages are read by a person, so a merge reaches them within the gap rather than within one tick.
 *
 * @param options the head of each repository, the stamp, and the times of the run
 * @param options.heads the head of each repository, by repository
 * @param options.stamp the stamp of the last complete publication, or `null` when there is none
 * @param options.now the time of the run
 * @param options.maxAgeMs the age a publication may reach before it is made again
 * @param options.minGapMs the least time between two publications that a moved head starts
 */
export function whyRun({ heads, stamp, now, maxAgeMs, minGapMs = MIN_GAP_MS }: WhyRunInput): string | null {
  if (stamp === null) return "no earlier publication is stamped";
  const moved = Object.keys(heads).filter((repository) => stamp.heads[repository] !== heads[repository]);
  if (moved.length > 0 && now - stamp.at >= minGapMs) return `main moved in ${moved.join(", ")}`;
  if (now - stamp.at >= maxAgeMs) return `the last publication is ${Math.round((now - stamp.at) / MS_PER_MINUTE)} minutes old (at most ${Math.round(maxAgeMs / MS_PER_MINUTE)})`;
  return null;
}
