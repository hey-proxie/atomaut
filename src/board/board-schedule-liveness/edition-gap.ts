/**
 * Whether editions are still arriving, read from the report issue's comments, and if not, which of the two causes it is.
 */

import { REPO } from "../board-data.ts";
import type { EditionGapInput, MissedDay } from "./edition-gap.types.ts";
import { EXIT } from "./liveness-verdict.ts";
import type { LivenessVerdict } from "./liveness-verdict.types.ts";

/**
 * How many days without an edition before this is a finding rather than a gap.
 *
 * THREE, and the number is argued rather than picked. One is normal: the gate refuses an edition when no
 * summary was written, which is the pipeline working. Two spans a weekend. Three consecutive days with no
 * edition is longer than any refusal this pipeline is designed to produce, so it is the first count at
 * which "the schedule is dead" beats "a summary was skipped" as an explanation — and it still has to say
 * which, because the count alone cannot.
 */
const STALE_AFTER_DAYS = 3;
const DAY_MS = 86_400_000;

/** The first line every published edition carries: `# Board report — 2026-09-06`. */
const EDITION_HEADING = /^#\s*Board report\s*[—-]\s*(\d{4}-\d{2}-\d{2})/m;

/**
 * The verdict, pure — so it is testable without a network, which is the only way a check about absence
 * can itself be shown to work. The IO around it is `main`. It asks about the edition, not the run: both workflows schedule two crons and gate on London's hour, so the wrong half of each pair exits successfully every day, and a run-based check would read green for a month with no edition. NO EDITION EVER is not the same as editions that stopped: the remedies differ, the first being a pipeline nobody has run and the second one that has died.
 * @param input what the verdict is read from
 * @param input.lastDay the day of the newest edition, or null
 * @param input.now the time of this check
 * @param input.hasSummary whether a summary was written for a day
 */
export function livenessVerdict({ lastDay, now, hasSummary }: EditionGapInput): LivenessVerdict {
  if (lastDay && daysSince(lastDay, now) < STALE_AFTER_DAYS) {
    return { code: EXIT.ALIVE, headline: `the last edition is ${lastDay}`, detail: "" };
  }
  const missed = missedDays({ lastDay, now, hasSummary });
  const withSummary = missed.filter((m) => m.summary);
  const since = sinceText(lastDay, now);
  if (withSummary.length === 0) {
    return pipelineRefusedVerdict(since);
  }
  return stoppedAfterSummaryVerdict(since, withSummary);
}

function sinceText(lastDay: string | null, now: Date): string {
  if (!lastDay) {
    return "NO board edition has ever been published to this issue";
  }
  return `no board edition since ${lastDay} (${daysSince(lastDay, now)} days)`;
}

function pipelineRefusedVerdict(since: string): LivenessVerdict {
  return { code: EXIT.ALIVE, headline: since,
    detail: "and no summary was written for any of those days, so the 08:00 gate refused exactly as it "
      + "is designed to. This is the pipeline working, not the schedule dying -- the missing thing is "
      + "the summary, which `board-summary-check.ts` already warns about at 07:15 on the morning of the edition (the board moved it off 21:00 on 2026-09-08, `2a1bdd92`: a summary written the evening before is a forecast about a night that has not happened)." };
}

function stoppedAfterSummaryVerdict(since: string, withSummary: MissedDay[]): LivenessVerdict {
  return { code: EXIT.STOPPED, headline: since,
    detail: `and a summary WAS written for ${withSummary.length} of those days `
      + `(${withSummary.map((m) => m.day).join(", ")}), so the gate had no reason to refuse. Something is `
      + "stopping the 08:00 job from publishing, and the first thing to check is whether GitHub has "
      + "disabled the schedule: a scheduled workflow is disabled after 60 days without repository "
      + "activity, silently, and produces no run and no red mark when it is.\n"
      + "  gh workflow list --repo " + REPO + "\n"
      + "  gh workflow enable board-report.yml --repo " + REPO };
}

/**
 * @param day the London date, `YYYY-MM-DD`
 * @param now the time to measure to
 * @returns the whole days from the start of `day` to `now`
 */
export function daysSince(day: string, now: Date): number {
  return Math.floor((now.getTime() - Date.parse(`${day}T00:00:00Z`)) / DAY_MS);
}

/**
 * The days between the last edition and today, and whether each one had a summary written for it.
 *
 * This is what separates the two causes. A day with a summary and no edition accuses the SCHEDULE; a day
 * with neither accuses nobody — the gate refused exactly as designed.
 * @param input the last edition, the clock and the summary check
 * @param input.lastDay the day of the newest edition, or null
 * @param input.now the time to count to
 * @param input.hasSummary whether a summary was written for a day
 */
export function missedDays({ lastDay, now, hasSummary }: EditionGapInput): MissedDay[] {
  const out = [];
  const start = lastDay ? Date.parse(`${lastDay}T00:00:00Z`) + DAY_MS : now.getTime() - STALE_AFTER_DAYS * DAY_MS;
  for (let timestamp = start; timestamp < now.getTime(); timestamp += DAY_MS) {
    const day = new Date(timestamp).toISOString().slice(0, 10);
    out.push({ day, summary: hasSummary(day) });
  }
  return out;
}

/**
 * The date of the newest published edition, or null when no comment looks like one.
 *
 * PARSED FROM THE EDITION'S OWN HEADING, not from the comment's `createdAt`. A re-run, an edit, or a
 * backfill would give a comment a timestamp that does not describe the day it reports on — and the board
 * reads the heading, so the heading is what "the last edition" means.
 * @param bodies the text of each comment on the report issue
 */
export function newestEditionDay(bodies: string[]): string | null {
  const days = bodies.map((body) => body.match(EDITION_HEADING)?.[1]).filter((d) => typeof d === "string");
  let newest: string | null = null;
  for (const day of days) if (newest === null || day > newest) newest = day;
  return newest;
}
