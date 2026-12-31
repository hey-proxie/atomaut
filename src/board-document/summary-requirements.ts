/**
 * The edition's hand-written summary: it must exist for a publish, stay within the word cap, and have been written recently.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { ROOT } from "../board/board-data.ts";
import { editionDay } from "../board/board-discussion.ts";
import { statedWritingTime } from "../board/board-summary-check/stated-writing-time.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import type { EditionSummary } from "./index.types.ts";
import type { SummaryWordCount } from "./summary-requirements.types.ts";

const SUMMARY_WORDS = 120;
/** The most a summary may be old at the render. The 07:25 write and the 08:00 render deliver the board's thirty minutes, and this is the backstop that catches a stale paragraph reaching them, so it is wider. */
const SUMMARY_FRESH_MINUTES = 60;

/**
 * The edition's summary for a publish: it must exist, be within the word cap, and have been written recently.
 * A missing summary stops the edition, because the only way to publish is for a person to have written one.
 * It uses the London day, because a UTC day asks for yesterday's summary between midnight and 01:00 London in summer.
 */
export function requirePublishedSummary() {
  const today = editionDay();
  const summary = summaryFor(today);
  if (!summary) {
    refuseMissingSummary(today);
  }
  requireWithinWordCap(summary, today);
  requireSummaryIsFresh(summary, today);
  return summary;
}

/**
 * REFUSES a missing summary, with the words the person needs to write one.
 * @param today the edition's day
 */
function refuseMissingSummary(today: string): never {
  throw new CommandStopError(`REFUSING to render: no executive summary for ${today}.\n\n`
    + `Write at most ${SUMMARY_WORDS} words in docs/board/summaries/${today}.md, answering three `
    + "things: are we on the date, what changed since yesterday, what must the board decide today.\n"
    + "It is written by hand, per edition, and is NOT assembled from the sections below it -- a "
    + "machine-written summary is the thing the chairman's rules forbid.\n"
    + "Nothing was written. A missing summary is a missing edition.", 5);
}

/**
 * REFUSES a summary over the word cap, when there is one.
 * @param summary the edition's summary, or null when there is none
 * @param today the edition's day
 */
function requireWithinWordCap(summary: SummaryWordCount | null, today: string) {
  if (!(summary && summary.words > SUMMARY_WORDS)) {
    return;
  }

  throw new CommandStopError(`REFUSING to render: the summary for ${today} is ${summary.words} words, over the `
    + `${SUMMARY_WORDS}-word cap. Cut it; that cap is what makes it a summary.`, 5);
}

/**
 * THE STATED WRITING TIME MUST BE TRUE AT THE MOMENT OF THE RENDER, and this is the only place that can
 * say so -- #589.
 *
 * It lived in `board-style.test.ts` until 2026-09-09, where it compared the summary's stated time against
 * the clock at TEST time. A unit suite runs on every pull request at every hour, so from 60 minutes after
 * the summary was written the whole queue failed on a document that was correct: measured this morning,
 * every open PR red at 09:05 London against a summary written at 08:05 and never touched by any of them.
 * The assertion was right and the place was wrong. Here, "now" IS the render, which is the only moment
 * the freshness of a board paragraph means anything.
 *
 * The board asked for thirty minutes -- "it should be as fresh as possible as a lot happens over night".
 * The SCHEDULE delivers that (the summary is written at 07:25 and the edition renders at 08:00); this is
 * the backstop that catches a stale one reaching the board, so it is the wider sixty.
 *
 * @param summary the edition's summary, or null when there is none
 * @param today the edition's day
 * @param now the moment of the render
 */
export function requireSummaryIsFresh(summary: EditionSummary | null, today: string, now: Date = new Date()) {
  if (!summary) return;
  const londonNow = londonClockAt(now);
  const stated = statedWritingTime(summary.text, now);
  if (!stated) {
    refuseUnstatedSummary(today);
  }
  if (stated.driftMinutes > SUMMARY_FRESH_MINUTES) {
    refuseStaleSummary(today, stated, londonNow);
  }
}

/**
 * REFUSES a summary that does not say when it was written.
 * @param today the edition's day
 */
function refuseUnstatedSummary(today: string): never {
  throw new CommandStopError(`REFUSING to render: the summary for ${today} does not say when it was written.\n`
    + 'Open it with "Written at HH:MM on D Month" -- a document the board reads at 08:00 must say how '
    + "old its one hand-written paragraph is, and a stated time nothing checks is decoration.", 5);
}

/**
 * REFUSES a summary whose stated writing time is past the freshness window.
 * @param today the edition's day
 * @param stated the writing time the summary states, and how far it is from now
 * @param londonNow London's wall clock at the render
 */
function refuseStaleSummary(today: string, stated: NonNullable<ReturnType<typeof statedWritingTime>>, londonNow: string): never {
  throw new CommandStopError(`REFUSING to render: the summary for ${today} says it was written at ${stated.stated} `
    + `and London now reads ${londonNow} -- ${stated.driftMinutes} minutes later, past the `
    + `${SUMMARY_FRESH_MINUTES}-minute window.\n`
    + "Rewrite it from the state at this moment. Do NOT adjust the time it claims: the claim is the "
    + "thing being checked, and editing it to pass is how a freshness rule becomes a formality.", 5);
}

/**
 * @param now the moment to read
 */
function londonClockAt(now: Date) {
  return new Intl.DateTimeFormat("en-GB",
    { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
}

/**
 * The hand-written executive summary for a given day, or null.
 * A summary assembled from the sections would repeat them, and the chairman's third rule forbids that, so a person writes the file and its absence stops the edition.
 * @param day the edition's day
 * @param root the directory the summaries folder sits under
 */
export function summaryFor(day: string, root: string = ROOT) {
  const file = path.join(root, "docs/board/summaries", `${day}.md`);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8").trim();
  return text ? { text, words: text.split(/\s+/).filter(Boolean).length, file } : null;
}

/**
 * The edition's summary for a render that publishes nothing: it may be absent, and when it is present it is held to the word cap.
 * It uses the London day, because a UTC day asks for yesterday's summary between midnight and 01:00 London in summer.
 */
export function previewSummary() {
  const today = editionDay();
  const summary = summaryFor(today);
  requireWithinWordCap(summary, today);
  return summary;
}
