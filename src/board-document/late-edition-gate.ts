/**
 * The late edition's gate: the four conditions a late render must meet before anything is collected, and London's clock they are read against.
 */
import { editionDay, todaysEditionExists } from "../board/board-discussion.ts";
import { statedWritingTime } from "../board/board-summary-check/stated-writing-time.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import type { EditionSummary } from "./index.types.ts";
import type { LateEditionRefusalInput } from "./late-edition-gate.types.ts";

export const LATE_EDITION_EARLIEST = 7 * 60 + 30;
export const LATE_EDITION_CUTOFF = 12 * 60;

/**
 * THE LATE GATE RUNS BEFORE ANYTHING IS COLLECTED OR RENDERED (#607). Every one of its four conditions is
 * knowable without the document, and a refusal that arrives after a render has spent a minute reading
 * GitHub is a refusal somebody learns to pre-empt by not running it.
 * @param summary the edition's summary, or null when there is none
 * @returns London's `HH:MM` at this moment, for the header
 */
export function requireLateEditionPermitted(summary: EditionSummary | null): string {
  const lateAt = londonNowHHMM();
  const refusal = lateEditionRefusal({ summary,
    stated: summary ? (statedWritingTime(summary.text, lateAt)?.stated ?? null) : null,
    editionExists: todaysEditionExists({ day: editionDay() }), londonNow: lateAt });
  if (refusal) throw new CommandStopError(`${refusal}\n\nNothing was written.`, 5);
  return lateAt;
}

const NO_SUMMARY_REFUSAL = "REFUSING a late edition: there is no summary for today.\n"
  + "A late edition is a late DOCUMENT, not a document without its one hand-written paragraph. "
  + "Write the summary first; the missing summary is the missing edition.";

const EDITION_EXISTS_REFUSAL = "REFUSING a late edition: today's edition already exists.\n"
  + "A late edition CREATES today's document; replacing one the board already has is `republish`'s "
  + "job, and the two are deliberately disjoint. Use `republish`.";

/**
 * THE VERDICT, PURE: may a LATE edition render right now? `null` to proceed; a refusal STRING otherwise.
 *
 * THE ORDER OF THE CHECKS IS ASSERTED BY A TEST, because each refusal sends the reader somewhere
 * different and the wrong one sends them to the wrong place. A missing summary reported as "too late"
 * would have somebody widening a time window over a paragraph nobody wrote.
 *
 * The four conditions are kept because a late path that becomes the normal one stops being read: the noon cut-off keeps it from being an evening document, and an existing edition sends the reader to republish.
 * @param given the late edition's facts
 * @param given.summary the summary, or null when there is none
 * @param given.stated the time the summary says it was written, or null
 * @param given.editionExists whether today's edition already exists
 * @param given.londonNow London's wall clock as HH:MM
 */
export function lateEditionRefusal({ summary, stated, editionExists, londonNow }: LateEditionRefusalInput): string | null {
  if (!summary) return NO_SUMMARY_REFUSAL;
  const statedMinutes = minutesOfDay(stated);
  if (statedMinutes === null) return unstatedRefusal();
  if (statedMinutes < LATE_EDITION_EARLIEST) return tooEarlyRefusal(stated);
  if (editionExists) return EDITION_EXISTS_REFUSAL;
  return clockRefusalOf(londonNow);
}

/** The refusal for a summary whose stated time is not HH:MM. */
function unstatedRefusal() {
  return "REFUSING a late edition: the summary does not say when it was written.\n"
    + 'Open it with "Written at HH:MM on D Month". A late edition claims in its own header that it is '
    + "late, and that claim is only checkable against a time the summary states.";
}

/**
 * @param stated the time the summary says it was written
 */
function tooEarlyRefusal(stated: string | null) {
  return `REFUSING a late edition: the summary says it was written at ${stated}, which is inside the `
    + "normal window.\nThis path exists for a summary written AFTER 07:30 London. A document written on "
    + "time does not need a header saying it is late -- run the ordinary render.";
}

/**
 * The refusals about London's clock: unreadable, or past the noon cut-off. Null when the clock allows a late edition.
 * @param londonNow London's wall clock as HH:MM
 */
function clockRefusalOf(londonNow: string) {
  const nowMinutes = minutesOfDay(londonNow);
  if (nowMinutes === null) {
    return `REFUSING a late edition: could not read the London time (${londonNow}).\n`
      + "Refusing rather than guessing: the whole of this path is a claim about what time it is.";
  }
  if (nowMinutes >= LATE_EDITION_CUTOFF) return pastCutoffRefusal(londonNow);
  return null;
}

/**
 * @param londonNow London's wall clock as HH:MM, past the cut-off
 */
function pastCutoffRefusal(londonNow: string) {
  return `REFUSING a late edition: London reads ${londonNow}, past the ${
    String(Math.floor(LATE_EDITION_CUTOFF / 60)).padStart(2, "0")}:00 cut-off.\n`
    + "A morning document must not arrive in the evening. What is late by hours is not a late edition, "
    + "it is tomorrow's problem, and a header nobody believes is worse than an absent document.";
}

/**
 * Pure: `"08:05"` -> 485. `null` for anything that is not HH:MM.
 * @param hhmm the time as HH:MM
 */
export function minutesOfDay(hhmm: string | null): number | null {
  const match = typeof hhmm === "string" ? hhmm.match(/^(\d{2}):(\d{2})$/) : null;
  if (!match) return null;
  const [hours, min] = [Number(match[1]), Number(match[2])];
  return hours < 24 && min < 60 ? hours * 60 + min : null;
}

/** London's wall clock as `HH:MM`, the one string every part of the late path agrees on. */
export function londonNowHHMM() {
  return new Intl.DateTimeFormat("en-GB",
    { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
}
