/**
 * The failure ledger's events for a claimed worker whose nudge went unanswered: one event per unanswered nudge, and the class key they are filed under.
 */
import { recordFailures } from "../failures/failure-ledger.ts";
import type { FailureEvent, RecordResult } from "../failures/failure-ledger.types.ts";
import type { Reading } from "../claim-stall/stall-causes-and-claim-readings.ts";
import type { LogSink, ReadingOfClaim } from "./claim-stall.types.ts";
import type { RecordStalledNudgesInput } from "./stalled-nudge-events.types.ts";

/**
 * The failure ledger's class key for a claimed worker that stopped (epic #4437). It is a constant of this file and not an entry of the ledger's seeded
 * `FAILURE_KINDS`: those files are #4452's and #4475's, and adding the key there is a one-line follow-up after they merge.
 */
export const CLAIMED_WORKER_STALLED = "claimed-worker-stalled";

/**
 * Append this tick's nudges to the failure ledger. NEVER THROWS INTO THE TICK (a recorder that stopped the tick would be the outage it records), and a
 * refused append is REPORTED by `recordFailures` and comes back as `refused`, never swallowed. `record` is the seam a test writes nowhere through.
 * @param given the tick's readings, time, ledger path and seams
 * @param given.readings the claim readings of this tick
 * @param given.now the tick's time, epoch ms
 * @param given.logPath the failure ledger's file
 * @param given.record appends the events, `recordFailures` unless a test passes its own
 * @param given.report says a line of text, on stderr unless a test passes its own
 */
export function recordStalledNudges({ readings, now, logPath, record = recordFailures, report = (line) => process.stderr.write(`${line}\n`) }: RecordStalledNudgesInput): RecordResult {
  try {
    return record({ logPath, events: stalledNudgeEvents(readings, now), now, report });
  } catch (error) {
    return notRecorded(error, report);
  }
}

function notRecorded(cause: unknown, report: LogSink): RecordResult {
  const refused = String((cause as Error)?.message ?? cause).split("\n", 1)[0].slice(0, 160);
  report(`${CLAIMED_WORKER_STALLED}: NOT RECORDED: ${refused}`);
  return { appended: 0, skipped: 0, refused };
}

/**
 * ONE EVENT PER UNANSWERED NUDGE, `<session>/#<row>/<nudge time>` (the nudge time in epoch ms, the spelling `nudgeKey` and the wake ledger carry, so a line
 * in one finds its line in the other). THE CLASS IS A NUDGE THE HOLDER DID NOT ANSWER, and the observable is the second reading's verdict
 * ({@link secondReading}): a `release` with `why: "stalled"` and a `nudgedAt`, i.e. nothing on the row moved after the nudge either. A FRESH nudge is
 * NOT an event (#4826): it is the guard working, and `repeatsIn` read each firing of it as a repeat of the class, so four nudges that all brought the
 * holder back (3 of the 4 rows closed within minutes) tripped `class-repeat` for a guard that had not failed. The fresh nudge stays recorded where it
 * already was, the wake ledger (`nudgeKey`).
 *
 * THE REF CARRIES `nudgedAt`, NOT `now`: the release is read on the tick it happens, long after the nudge, and a ref that moved with the tick would make
 * one episode two lines. A `nudged` reading is the same episode still inside its grace and is NOT an event, EXCEPT ONE THAT IS `idleAgain` (agent-org#860): the
 * holder was told, and was idle for a full period after the delivery with nothing moved and nothing declared. That is the second idle period the chairman's rule
 * files an incident for, and it is read on the tick, because a holder that is never released (a `Claimed-nothing:` claim, #3407; an open pull request of its own,
 * #2999; a keyed row, agent-org#834) never reaches the release this writer used to wait for. The ref is the same, so the release that may follow is the same line.
 * A second row's unanswered nudge is a different ref, which is what `repeatsIn` counts as a repeat of the class.
 * A release later than an `idleAgain` reading is the same episode, and `recordFailures` skips a (key, ref) already logged, so both carry the same ref.
 * A nudge that supersedes an unanswered one carries that unanswered ref too.
 * @param readings the claim readings of this tick
 * @param now the tick's time, epoch ms
 */
export function stalledNudgeEvents(readings: ReadingOfClaim[] | undefined, now: number): FailureEvent[] {
  const events: FailureEvent[] = [];
  const pairs = readings ?? [];
  for (const { facts, reading } of pairs) {
    const unanswered = unansweredNudgeOf(reading);
    if (unanswered !== null) events.push({ classKey: CLAIMED_WORKER_STALLED, ref: `${facts.session}/#${facts.row}/${unanswered}`, at: now });
  }
  return events;
}

/**
 * When the nudge that `reading` says went unanswered was sent, or null when it says none did.
 * @param reading one claim's reading
 */
function unansweredNudgeOf(reading: Reading): number | null {
  if (reading.kind === "release") return reading.why === "stalled" ? reading.nudgedAt : null;
  if (reading.kind === "nudged") return reading.idleAgain === true ? reading.nudgedAt : null;
  return reading.kind === "nudge" ? (reading.unanswered ?? null) : null;
}
