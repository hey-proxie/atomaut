/**
 * Escalating a stuck cause: each stuck line is taken to the row that asks `ceo` about it, labelled or filed, and recorded so it is asked once per run.
 */
import { guardedGh, codeRepositoryOf } from "../exit-and-limits.ts";
import { subjectMention } from "../../review/review-attribution.ts";
import { rows } from "../../plugins/rows.ts";
import { attempt } from "../../lib/attempt.ts";
import { MAX_DELIVERIES } from "../fyi-delivery-and-limits.ts";
import { ESCALATION_LABEL, stuckSubjectOf, outageOf, type Asker } from "./stuck-cause-keys.ts";
import { stuckRowWording, primaryBoard, fileRepositoryRow, closeAnsweredRow, reaskFiledRow, type Board } from "./filed-stuck-rows.ts";
import { askOnce, reaskCleared } from "./row-label-reask.ts";

/**
 * Label every stuck cause's row `answer:ceo`, ONCE PER RUN, and say which could not be.
 *
 * A key addressed TO `ceo` is escalated to `ceo` all the same: if its `answer-owed` order is itself the stuck one, the
 * row already carries the label, the add is a no-op, and the memory below is what ends it.
 *
 * ONCE PER RUN, BECAUSE REMOVING THE LABEL IS AN ANSWER (#2462). Whoever removes `answer:ceo` has read the
 * escalation; the key is still at the cap and still emitted, so without a memory of having escalated it the next
 * tick labelled the row again 28 s later. `escalated` is that memory (`escalatedKeys`) and `record` writes it. The
 * count question, answered: removal LEAVES THE KEY CAPPED AND SILENT until the causeKey changes or the cause stops
 * being emitted (`RESET`), rather than resetting the count. A reset would offer the same unchanged cause to the
 * sessions that already failed to act on it six times, for two more hours, on the strength of an answer that named
 * no change; the person who wants it offered again ends the run by hand with a `RESET` line.
 *
 * FAILS OPEN AND LOUD: a `gh` refusal is reported, never swallowed, and NOT recorded -- so the next tick tries again.
 * The alternative -- a breaker whose alarm silently fails -- is the exact shape being fixed.
 *
 *
 *
 * NOT WHEN THE SESSION CANNOT ANSWER (#2256). A cause's key opens with the session it was addressed to, and one whose
 * session is out of allowance NOW is not a stuck row: `unavailable` says so, the line goes to the tick log INSTEAD of
 * to the row, and nothing is recorded, so the same key escalates the tick after the session is back if it is still at
 * the cap. `engineers` is a pool, not a session, and is not asked.
 *
 * THE LABEL CARRIES ITS QUESTION (#3874). `answer:ceo` set by the tick's own account with nothing written was read as the worker's question,
 * answered by a guess, and the worker read the guess as an answer to a question it never asked (#3289, 63 minutes). So when `ask` is given the
 * comment that says what is asked is written FIRST and the label second, one call site: a comment that fails is a `COULD NOT ESCALATE` with no
 * label and no record, and the next tick tries again. `ask` is `null` only for a caller that opts out; `escalationMemory` always supplies it.
 *
 * AND A CLEARED CAUSE IS ASKED AGAIN, ONCE ({@link reaskCleared}): an `ALREADY ESCALATED` key whose label was removed an hour ago and is still true.
 * A FILED row has no number here: its answer closes it ({@link closeAnsweredRow}, #622) and the closed row is what {@link reaskFiledRow} reads (#656).
 *
 * @param stuck the stuck causes' lines, one per stuck cause.
 * @param run the seam `gh` calls run through, `guardedGh` by default.
 * @param given the seams and the memory the escalations use.
 * @param given.log the seam each line is said through, stderr by default.
 * @param given.escalated the cause keys already escalated.
 * @param given.record writes a cause key down as escalated.
 * @param given.unavailable the reason a session cannot answer now, or `null`.
 * @param given.repoOf the repository a keyed subject names, or `null`.
 * @param given.ask the asker that posts the question, or `null` to opt out.
 * @param given.boardOf the board a filed row is put on, or `null`.
 */
export function escalateStuck(stuck: string[], run: (args: string[]) => string = guardedGh,
  { log = (line: string) => process.stderr.write(line), escalated = new Set(), record = () => {}, unavailable = () => null, repoOf = codeRepositoryOf, ask = null, boardOf = primaryBoard }: {
      log?: (line: string) => void; escalated?: Set<string>; record?: (key: string) => void; unavailable?: (label: string) => string | null; repoOf?: (repoKey: string) => string | null;
      ask?: Asker | null; boardOf?: () => Board | null;
  } = {}) {
  const labelled = [];
  for (const line of stuck ?? []) labelled.push(...escalateOneLine(line, { run, log, escalated, record, unavailable, repoOf, ask, boardOf }));
  return labelled;
}

/** The seams one stuck line is escalated through, and the memory the escalations are recorded in. */
type EscalationSeams = {
  run: (args: string[]) => string; log: (line: string) => void; escalated: Set<string>; record: (key: string) => void;
  unavailable: (label: string) => string | null; repoOf: (repoKey: string) => string | null; ask: Asker | null; boardOf: () => Board | null;
};

/**
 * One stuck line, taken from its key to its escalation: the target is found, the already-escalated and the outage exits are taken, and the row is labelled or filed.
 * @param line the stuck line
 * @param seams the seams the line is escalated through
 * @returns the rows this line labelled
 */
function escalateOneLine(line: string, seams: EscalationSeams): number[] {
  const key = String(line).split(":")[0];
  const target = escalationTargetOf(key, { repoOf: seams.repoOf, boardOf: seams.boardOf });
  if (target === null) return unplacedLine({ line, log: seams.log });
  const ref = target.ref;
  if (seams.escalated.has(key)) return alreadyEscalatedLine({ key, ref, target, seams });
  const outage = outageOf(key, seams.unavailable);
  if (outage !== null) return outageLine({ key, ref, outage, log: seams.log });
  const row = escalateOne({ key, ref, target, ask: seams.ask, run: seams.run, log: seams.log, record: seams.record });
  return row === null ? [] : [row];
}

function unplacedLine({ line, log }: { line: string; log: (line: string) => void; }): number[] {
  log(`STUCK ${line} -- names no row of a repository this project declares, so it cannot be escalated; read the key\n`);
  return [];
}

function alreadyEscalatedLine({ key, ref, target, seams }: { key: string; ref: string; target: EscalationTarget; seams: EscalationSeams; }): number[] {
  seams.log(`ALREADY ESCALATED ${ref} (${key}) -- a removed label is an answer; it stays off until the cause changes\n`);
  return reaskAfterRemoval({ key, target, ask: seams.ask, run: seams.run, log: seams.log });
}

function outageLine({ key, ref, outage, log }: { key: string; ref: string; outage: string; log: (line: string) => void; }): number[] {
  log(`NOT ESCALATED ${ref} (${key}) -- ${outage}; a session that cannot answer is not a stuck row\n`);
  return [];
}

/** The pieces a cleared key's re-asks need: the key, where it lands, the asker, and the seams they are said through. */
type ClearedReask = { key: string; target: EscalationTarget; ask: Asker | null; run: (args: string[]) => string; log: (line: string) => void; };

/**
 * A key already escalated: the cause offered once more when the session can answer, and a filed row closed and asked again when it is answered.
 * @param reask the key, where it lands, the asker, and the seams
 * @param reask.key the cause's dedupe key
 * @param reask.target where the escalation lands
 * @param reask.ask the asker, or `null` when the caller opts out
 * @param reask.run the seam `gh` calls run through
 * @param reask.log the seam a line is said through
 * @returns the rows the re-asks labelled
 */
function reaskAfterRemoval({ key, target, ask, run, log }: ClearedReask): number[] {
  if (ask !== null && target.row !== null) reaskCleared({ row: target.row, key }, { run, log, ask });
  if (target.title === null) return [];
  closeAnsweredRow({ title: target.title, key }, { run, log });
  if (ask === null) return [];
  const again = reaskFiledRow({ title: target.title, key, place: target.place }, { run, log, ask });
  return again === null ? [] : [again];
}

/** The pieces one stuck line's escalation needs: its key and ref, where it lands, the asker, the seams, and the memory. */
type StuckEscalation = { key: string; ref: string; target: EscalationTarget; ask: Asker | null; run: (args: string[]) => string; log: (line: string) => void; record: (key: string) => void; };

/**
 * One stuck line's escalation itself: the asker is offered the cause, the row is placed, and the escalation is recorded. A refusal is said and not recorded, so the next tick tries again.
 * @param escalation the key and ref, where it lands, the asker, the seams, and the memory
 * @param escalation.key the cause's dedupe key
 * @param escalation.ref the row's ref
 * @param escalation.target where the escalation lands
 * @param escalation.ask the asker, or `null` when the caller opts out
 * @param escalation.run the seam `gh` calls run through
 * @param escalation.log the seam a line is said through
 * @param escalation.record the memory the escalation is written to
 * @returns the row it placed, or `null` when the escalation was refused
 */
function escalateOne({ key, ref, target, ask, run, log, record }: StuckEscalation): number | null {
  const placed = tryPlace({ key, ref, target, ask, run, log });
  if (placed === null) return null;
  recordEscalation({ key, ref, record, log });
  return placed.row;
}

/**
 * The cause offered to the asker and the row placed, or `null` when either was refused: the refusal is said, never thrown.
 * @param place the key and ref, where it lands, the asker, and the seams
 * @param place.key the cause's dedupe key
 * @param place.ref the row's ref
 * @param place.target where the escalation lands
 * @param place.ask the asker, or `null` when the caller opts out
 * @param place.run the seam `gh` calls run through
 * @param place.log the seam a line is said through
 * @returns the row placed (it may be unnumbered), or `null` when refused
 */
function tryPlace({ key, ref, target, ask, run, log }: { key: string; ref: string; target: EscalationTarget; ask: Asker | null; run: (args: string[]) => string; log: (line: string) => void; }): { row: number | null; } | null {
  try {
    if (ask !== null && target.row !== null) askOnce({ row: target.row, key }, { run, ask });
    return sayPlaced({ ref, target, run, log });
  } catch (err: any) {
    return sayCouldNotEscalate({ ref, err, log });
  }
}

/**
 * The escalation's row placed -- the primary's row labelled, or a repository's row filed -- and the escalation said.
 * @param place the ref, where the escalation lands, and the seams
 * @param place.ref the row's ref
 * @param place.target where the escalation lands
 * @param place.run the seam `gh` calls run through
 * @param place.log the seam a line is said through
 * @returns the row placed, numbered or not
 */
function sayPlaced({ ref, target, run, log }: { ref: string; target: EscalationTarget; run: (args: string[]) => string; log: (line: string) => void; }): { row: number | null; } {
  const row = target.place(run);
  log(`ESCALATED ${ref} -> ${ESCALATION_LABEL} (cause offered ${MAX_DELIVERIES}+ times, still true)\n`);
  return { row };
}

/**
 * A refused escalation said: the row is not labelled and not recorded, so the next tick tries again.
 * @param refusal the ref, what was thrown, and the seam the line is said through
 * @param refusal.ref the row's ref
 * @param refusal.err what the escalation threw
 * @param refusal.log the seam a line is said through
 * @returns `null`, so the caller ends the line without recording it
 */
function sayCouldNotEscalate({ ref, err, log }: { ref: string; err: any; log: (line: string) => void; }): null {
  log(`COULD NOT ESCALATE ${ref}: ${String(err?.message ?? err).split("\n")[0].slice(0, 90)}\n`);
  return null;
}

/** Where a stuck cause's escalation lands: the ref it is said by, the primary's row when it is a label, a filed row's title, and the call that places it. */
type EscalationTarget = { ref: string; row: number | null; title: string | null; place: (run: (args: string[]) => string) => number | null; };

/**
 * Where a stuck cause's escalation lands, or `null` when it cannot (#3086): the primary's row is LABELLED, and a declared code
 * repository's red is FILED as a row in the primary's tracker (see {@link stuckRowOf} for why a label cannot reach `ceo` there).
 * A keyed subject the project's declaration does not list is `null`: it is not the primary's and is not known to be anyone's.
 * `place` answers the row number it labelled or filed, or `null` when `gh` did not say.
 *
 * `row` is the primary's row number when the escalation is a LABEL on it, and `null` when it is a filed row (which carries its own body).
 * `title` is a filed row's title, the key {@link fileRepositoryRow} and {@link closeAnsweredRow} both find it by, and `null` for a label.
 *
 * A keyed epic is no red, and its label cannot be set from the primary's tracker, so it is not escalated.
 * @param key the cause key, whose subject is read from it.
 * @param given the seams the target is found through.
 * @param given.repoOf the repository a keyed subject names, or `null`.
 * @param given.boardOf the board a filed row is put on, or `null`.
 */
function escalationTargetOf(key: string, { repoOf, boardOf }: { repoOf: (repoKey: string) => string | null; boardOf: () => Board | null; }): EscalationTarget | null {
  const subject = stuckSubjectOf(key);
  if (subject === null) return null;
  if (subject.repoKey === "") return primaryRowTarget(subject.number as number);
  if (/\/epic-/.test(key)) return null;
  const repo = repoOf(subject.repoKey);
  if (repo === null) return null;
  const ref = subject.number === null ? `${subject.repoKey}@${subject.sha8}` : subjectMention({ repoKey: subject.repoKey, number: subject.number });
  return { ref, row: null, title: stuckRowWording({ ref, repo, key }).title, place: (run) => fileRepositoryRow({ ref, repo, key, board: boardOf() }, run) };
}

function primaryRowTarget(row: number): EscalationTarget {
  return {
    ref: `#${row}`,
    row,
    title: null,
    place: (run) => {
      rows().addLabelToRow({ number: row, label: ESCALATION_LABEL, run });
      return row;
    },
  };
}

/**
 * Write down that `key` was escalated. A ledger that cannot be written (ENOSPC took the host's tools for three hours
 * on 2026-09-25) means the next tick labels again, so that is said rather than swallowed.
 * @param given the cause key, the row's ref, and the seams the escalation is written through.
 * @param given.key the cause key that was escalated.
 * @param given.ref the row's ref, as the log names it.
 * @param given.record writes the key down as escalated.
 * @param given.log the seam a line is said through.
 */
function recordEscalation({ key, ref, record, log }: { key: string; ref: string; record: (key: string) => void; log: (line: string) => void; }) {
  const recorded = attempt(() => record(key));
  if (!recorded.ok) {
    log(`COULD NOT RECORD the escalation of ${ref}, so the next tick labels it again: `
      + `${String((recorded.error as any)?.message ?? recorded.error).split("\n")[0].slice(0, 90)}\n`);
  }
}
