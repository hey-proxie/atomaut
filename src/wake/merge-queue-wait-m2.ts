/**
 * Split out of `src/wake/merge-queue-wait.ts` so every part stays within 500 lines (max-lines burndown, module 36 declarations).,Moved: Asker, Board, ClearedReask, EscalationSeams, FILED_STATUS, MERGE_QUEUE_WAIT_REFUSAL, REASK_AFTER_MS, SpareWorktree, StuckEscalation, TITLED_READ_NEWEST, answeredComment, askOnce, boardFiledRow, causeKindOf, closeAnsweredRow, commentAwaitsLabel, escalateOne, escalateOneLine, escalationComment, escalationMarker, escalationTargetOf, fileRepositoryRow, filedReaskComment, primaryBoard, reaskAfterRemoval, reaskCleared, reaskComment, reaskFiledRow, reaskMarker, refusalReport, rowsTitled, sessionOfKey, splitRefusals, startBudgetDeferrals, stuckRowWording, tryPlace. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { ANSWER_PREFIX } from "../waiting-condition.ts";
import { subjectMention } from "../review-attribution.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { REPO } from "../project-identity.ts";
import { rows } from "../plugins/rows.ts";
import { PARKED_LABEL } from "../wait-condition.ts";
import { readRowsByLabel, readUnlessRefused } from "../ticket-port/rows-by-label.ts";
import { firstLine } from "../herdr-agents.ts";
import {
  BUSY_SEAT_REFUSAL, CAPACITY_REFUSAL, CAPACITY_WAIT_LIMIT_MS, MERGE_QUEUE_WAIT_PHRASE,
} from "./session-endings.ts";
import { BUSY_SEAT_DEFERRAL_MS } from "./exit-and-limits.ts";
import { MAX_DELIVERIES } from "./fyi-delivery-and-limits.ts";
import { attempt } from "../lib/attempt.ts";
import {
  ESCALATION_LABEL, FILED_STUCK_ROW_LABELS, MERGE_QUEUE_WAIT_LIMIT_MS, START_BUDGET_REFUSAL,
  labelRemoval, lastLabelEvent, outageOf, recordEscalation, rowComments, sayCouldNotEscalate,
  sayPlaced, stuckSubjectOf,
} from "./merge-queue-wait-m1.ts";
import type { EscalationTarget } from "./merge-queue-wait-m1.ts";

/** `<causeKey>: <whatever routed it>; no spawn: #N waits for <PR>, which is in the merge queue: ...`, as {@link spawnClaimability} words it. No `;` inside the capture. */
const MERGE_QUEUE_WAIT_REFUSAL = new RegExp(String.raw`^(\S+): .*; no spawn: (#\d+ waits for [^;]*${MERGE_QUEUE_WAIT_PHRASE}[^;]*)$`);

/** How many of a tick's refusals are start-budget deferrals ({@link START_BUDGET_REFUSAL}): the number the tick's log names. */
export function startBudgetDeferrals(refused: readonly string[]): number {
  return refused.filter((line) => START_BUDGET_REFUSAL.test(line)).length;
}

/**
 * What a tick says about its refusals, and whether any of them is a fault (#3029).
 *
 * A busy seat's order is `DEFERRED`, with its age, and is NOT counted: it is waiting its turn, which is what the queue is for. Past
 * {@link BUSY_SEAT_DEFERRAL_MS} it is a fault like the rest, because a seat `working` for hours IS "no session is taking this work". A READY ROW
 * WAITING FOR A FREE SEAT is the same, under {@link CAPACITY_WAIT_LIMIT_MS} (#3266). Every other
 * refusal is `UNDELIVERED` and counted, and only those make the tick exit ATTENTION.
 *
 * @param refused every `<causeKey>: <reason>` line the tick refused
 * @param ageOf each key's wait so far, in ms
 * @returns `summary` is null when nothing was a fault
 */
export function refusalReport(refused: string[], ageOf: (keys: string[]) => Map<string, number>): { deferred: string[]; undelivered: string[]; summary: string | null; } {
  const { busy, faults } = splitRefusals(refused);
  const ages = ageOf(busy.map((b) => b.key));
  const minutes = (key: string) => Math.round((ages.get(key) ?? 0) / 60_000);
  const isOverdue = (b: { key: string; limitMs: number; }) => (ages.get(b.key) ?? 0) > b.limitMs;
  const overdue = busy.filter(isOverdue);
  const waiting = busy.filter((b) => !isOverdue(b));
  const undelivered = [...faults, ...overdue.map((b) => `${b.line} (deferred ${minutes(b.key)} min, over the ${b.limitMs / 60_000}-minute limit for ${b.limitFor})`)];
  return {
    deferred: waiting.map((b) => `${b.key}: ${b.reason} (waiting ${minutes(b.key)} min; retried next tick)`),
    undelivered,
    summary: undelivered.length === 0 ? null : `${undelivered.length} order(s) had nowhere to go. A derived cause is NOT in the `
      + "ledger and an authored one is still in the queue, so both are retried on the next tick; if this "
      + "repeats, no session is taking this work.\n",
  };
}

/**
 * Which of a tick's refusals are a seat WAITING ITS TURN and which are an order that has no way to arrive (#3029).
 *
 * ONE SUMMARY LINE FOR BOTH IS WHAT KEPT `N order(s) had nowhere to go` IN THE JOURNAL FOR 30 TICKS: `ceo` was `working` on a 24-minute turn
 * and held two queued orders, so 103 of the window's 188 refusals were that, and the 85 that were faults (a refused start, a handoff for a
 * reviewer whose PR had merged, a B4 offer with no taker) shared its line and could not be told from it.
 *
 * @param refused every `<causeKey>: <reason>` line the tick refused
 * A READY ROW WAITING FOR A FREE SEAT IS THE SAME KIND OF WAIT (#3266): every seat `working` or holding its one row, nobody idle to blame. It is
 * deferred under its own, shorter limit, which is why each entry carries `limitMs` and `limitFor` (the clause that names it when it is overdue).
 */
export function splitRefusals(refused: string[]): { busy: { key: string; reason: string; line: string; limitMs: number; limitFor: string; }[]; faults: string[]; } {
  const busy: { key: string; reason: string; line: string; limitMs: number; limitFor: string; }[] = [];
  const faults: string[] = [];
  for (const line of refused) {
    const seat = BUSY_SEAT_REFUSAL.exec(line);
    const capacity = CAPACITY_REFUSAL.exec(line);
    const queued = MERGE_QUEUE_WAIT_REFUSAL.exec(line);
    const startsSpent = START_BUDGET_REFUSAL.exec(line);
    if (seat) busy.push({ key: seat[1], reason: seat[2], line, limitMs: BUSY_SEAT_DEFERRAL_MS, limitFor: "a seat mid-turn" });
    else if (capacity) busy.push({ key: capacity[1], reason: capacity[2], line, limitMs: CAPACITY_WAIT_LIMIT_MS, limitFor: "a free engineer seat" });
    else if (queued) busy.push({ key: queued[1], reason: queued[2], line, limitMs: MERGE_QUEUE_WAIT_LIMIT_MS, limitFor: "a pull request in the merge queue" });
    else if (startsSpent) busy.push({ key: startsSpent[1], reason: startsSpent[2], line, limitMs: CAPACITY_WAIT_LIMIT_MS, limitFor: "the start budget" });
    else faults.push(line);
  }
  return { busy, faults };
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
export function escalateOneLine(line: string, seams: EscalationSeams): number[] {
  const key = String(line).split(":")[0];
  const target = escalationTargetOf(key, { repoOf: seams.repoOf, boardOf: seams.boardOf });
  if (target === null) { seams.log(`STUCK ${line} -- names no row of a repository this project declares, so it cannot be escalated; read the key\n`); return []; }
  const ref = target.ref;
  if (seams.escalated.has(key)) { seams.log(`ALREADY ESCALATED ${ref} (${key}) -- a removed label is an answer; it stays off until the cause changes\n`); return reaskAfterRemoval({ key, target, ask: seams.ask, run: seams.run, log: seams.log }); }
  const outage = outageOf(key, seams.unavailable);
  if (outage !== null) { seams.log(`NOT ESCALATED ${ref} (${key}) -- ${outage}; a session that cannot answer is not a stuck row\n`); return []; }
  const row = escalateOne({ key, ref, target, ask: seams.ask, run: seams.run, log: seams.log, record: seams.record });
  return row === null ? [] : [row];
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
  recordEscalation(key, ref, record, log);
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
 * Where a stuck cause's escalation lands, or `null` when it cannot (#3086): the primary's row is LABELLED, and a declared code
 * repository's red is FILED as a row in the primary's tracker (see {@link stuckRowOf} for why a label cannot reach `ceo` there).
 * A keyed subject the project's declaration does not list is `null`: it is not the primary's and is not known to be anyone's.
 * `place` answers the row number it labelled or filed, or `null` when `gh` did not say.
 *
 * `row` is the primary's row number when the escalation is a LABEL on it, and `null` when it is a filed row (which carries its own body).
 * `title` is a filed row's title, the key {@link fileRepositoryRow} and {@link closeAnsweredRow} both find it by, and `null` for a label.
 */
function escalationTargetOf(key: string, { repoOf, boardOf }: { repoOf: (repoKey: string) => string | null; boardOf: () => Board | null; }): EscalationTarget | null {
  const subject = stuckSubjectOf(key);
  if (subject === null) return null;
  if (subject.repoKey === "") {
    const row = (subject.number as number);
    return { ref: `#${row}`, row, title: null, place: (run) => { rows().addLabelToRow({ number: row, label: ESCALATION_LABEL, run }); return row; } };
  }
  // A keyed EPIC is not a red: the row filed below says `main` is red, which it is not, and its label cannot be set from the primary's tracker.
  if (/\/epic-/.test(key)) return null;
  const repo = repoOf(subject.repoKey);
  if (repo === null) return null;
  const ref = subject.number === null ? `${subject.repoKey}@${subject.sha8}` : subjectMention({ repoKey: subject.repoKey, number: subject.number });
  return { ref, row: null, title: stuckRowWording({ ref, repo, key }).title, place: (run) => fileRepositoryRow({ ref, repo, key, board: boardOf() }, run) };
}

/** A Project board a row is put on: `gh project item-add <number> --owner <owner>`. */
export type Board = { owner: string; number: number; };

/** The board of the tracker `gh issue create` files into (the primary's, #4727), or `null` when the declaration lists none for it. */
export const primaryBoard = (): Board | null => homeProjectDeclaration().tracker.find((tracker) => tracker.repo === REPO)?.board ?? null;

/** The Status a filed stuck-cause row sits at: `parked` is decided-not-to-do-now, which the board reads as Backlog (`row-file`'s `boardingFor`). */
const FILED_STATUS = "Backlog";

/**
 * File the row `ceo` reads for a stuck cause in another repository, once: an OPEN `answer:ceo` issue already titled for `ref` is the
 * row (the ledger could not be written, or another tick got there first), so a second is not filed and nothing is written to it.
 *
 * THE ROW IS BORN IN A STATE (#4727): {@link FILED_STUCK_ROW_LABELS} in the create, and the board add as part of filing rather than a repair
 * after it. Born with only `answer:ceo` it had no state label, no declaration and no board item, so `row-off-board` and
 * `row-without-exactly-one-state` fired on it within 20 minutes (#4716) and cost `product-manager` two wakes.
 *
 * @returns the row's number, or `null` when `gh` printed none (so nothing could be boarded)
 */
function fileRepositoryRow({ ref, repo, key, board }: { ref: string; repo: string; key: string; board: Board | null; }, run: (args: string[]) => string): number | null {
  const { title, body } = stuckRowWording({ ref, repo, key });
  const open = readRowsByLabel({ label: ESCALATION_LABEL, state: "OPEN", select: "number title", run });
  const existing = open.find((row: { title: string; }) => row.title === title);
  if (existing !== undefined) return existing.number;
  const made = rows().fileRowWithLabels({ title, body, labels: FILED_STUCK_ROW_LABELS, run });
  const filed = /(\S+\/issues\/(\d+))\s*$/.exec(made);
  if (filed === null) return null;
  const number = Number(filed[2]);
  boardFiledRow({ url: filed[1], number }, board, run);
  return number;
}

/**
 * The title and body of the row filed for a stuck cause in another repository, worded for WHAT IS STUCK (a11ign/a11ign#4360): only a
 * `trunk-red` cause says `main` is red. A `pr-checks-failing` cause is a pull request that may be waiting on something, so the question
 * it asks is that, not whether trunk is red (`ceo` spent a read proving a lab `main` green for a title that said otherwise); any other
 * kind is worded by its own name. The title is the dedupe key, so each kind keeps its own.
 */
function stuckRowWording({ ref, repo, key }: { ref: string; repo: string; key: string; }): { title: string; body: string; } {
  const kind = causeKindOf(key);
  const offered = `A \`${kind}\` order for \`${repo}\` was offered ${MAX_DELIVERIES} times and is still true (\`${key}\`), so it is `
    + "escalated here, the one place `ceo` reads for a repository whose pull requests are not in this tracker (#3086).\n\n";
  const answer = `Removing \`${ESCALATION_LABEL}\` is the answer.\n`;
  if (kind === "trunk-red") {
    return {
      title: `Stuck trunk-red: ${ref} -- \`main\` of ${repo} is red and nothing has fixed it`,
      body: `${offered}Fix \`main\` of ${repo}, or say why it should stay red. ${answer}`,
    };
  }
  if (kind === "pr-checks-failing") {
    return {
      title: `Stuck pr-checks-failing: ${ref} -- a pull request of ${repo} is red and nothing has fixed it`,
      body: `${offered}The stuck thing is the pull request ${ref}, not \`main\` of ${repo}. The question is whether it is waiting on something `
        + `(another row, a native chain, a review), not whether trunk is red: read the pull request before touching trunk. ${answer}`,
    };
  }
  return {
    title: `Stuck ${kind}: ${ref} -- a \`${kind}\` cause for ${repo} is stuck and nothing has answered it`,
    body: `${offered}Say what the \`${kind}\` cause is waiting on, or clear it. ${answer}`,
  };
}

/** The cause kind a key carries: `<session>/<cause>/<subject>/...`, the segment `stuckSubjectOf` splits around. */
const causeKindOf = (key: string) => key.split("/")[1] ?? "";

/**
 * Put a filed row on the board at {@link FILED_STATUS}: the add, then the Status, the order `row-file`'s `boardAndVerify` keeps (an item with no
 * Status is a card nobody can place). It throws, naming the row FIRST because `escalateStuck` cuts the line it logs at 90 characters, because a row
 * filed and left off the board is the defect this exists to end and the next tick's title dedupe will find it and write nothing: the failure is
 * read once, here, in the tick log.
 */
function boardFiledRow({ url, number }: { url: string; number: number; }, board: Board | null, run: (args: string[]) => string): void {
  if (board === null) throw new Error(`#${number} filed but OFF THE BOARD: no board declared`);
  try {
    rows().addRowToProject({ owner: board.owner, projectNumber: board.number, url, run });
    rows().setProjectStatus({ owner: board.owner, projectNumber: board.number, url, status: FILED_STATUS, run });
  } catch (err: any) {
    throw new Error(`#${number} filed but OFF THE BOARD: ${firstLine(err, 120)}`, { cause: err });
  }
}

/**
 * Close the row {@link fileRepositoryRow} filed once its `answer:ceo` is gone (#622). Removing the label is the answer, and the row asks
 * nothing after it: left open it is a `parked` row with no wait, which `board-truth-audit` names to `product-manager`. A label row has its
 * re-ask ({@link reaskCleared}); a filed row has no number here, so it is found as {@link fileRepositoryRow} finds it, by title, and
 * its mark is the same one, read the other way: filing looks among the open rows that CARRY the label, this among the `parked` ones that do not.
 *
 * LEFT ALONE: a row that still carries any `answer:` label (an `answer:<session>` swapped in for `answer:ceo` is a ruling re-routed, not
 * given), and a row that is no longer `parked` (someone moved it on, and closing it would discard work). The key stays escalated, so the cause
 * is quiet for {@link REASK_AFTER_MS}; after it {@link reaskFiledRow} reads the closed row and files one more, once (#656).
 *
 * `--limit 100` reads the open `parked` rows of the tracker (5 when this was written); a row past it is not found and stays open, as before.
 * FAILS LOUD and is retried next tick: a `gh` refusal is a `COULD NOT CLOSE` line, never a throw into the tick.
 *
 * @returns the rows it closed
 */
function closeAnsweredRow({ title, key }: { title: string; key: string; }, { run, log }: { run: (args: string[]) => string; log: (line: string) => void; }): number[] {
  const closed: number[] = [];
  const done = attempt(() => {
    const parked: { number: number; title: string; labels: { name: string; }[]; }[] = readRowsByLabel(
      { label: PARKED_LABEL, state: "OPEN", select: "number title labels(first:50){nodes{name}}", run })
      .map((row) => ({ number: row.number, title: row.title, labels: row.labels.nodes }));
    const filed = parked.filter((row) => row.title === title);
    if (filed.some((row) => row.labels.some((label) => label.name.startsWith(ANSWER_PREFIX)))) return;
    for (const row of filed) {
      rows().closeHomeRowWithComment({ number: row.number, comment: answeredComment(key), run });
      closed.push(row.number);
      log(`ANSWERED #${row.number} (${key}) -- ${ESCALATION_LABEL} was removed, so the row is closed\n`);
    }
  });
  if (!done.ok) log(`COULD NOT CLOSE ANSWERED ROW (${key}): ${String((done.error as any)?.message ?? done.error).split("\n")[0].slice(0, 90)}\n`);
  return closed;
}

/** #5074: how many of the NEWEST closed parked rows, and newest open rows, {@link rowsTitled} reads (two connection pages each). */
const TITLED_READ_NEWEST = 200;

/**
 * File a filed stuck-cause row once more when the one that asked about the cause was closed an hour ago and the cause is still emitted (#656).
 * A label row is asked again by {@link reaskCleared}; a filed row's key stays in the ledger's `escalated` set, so without this a cause that was
 * still true after the close was silent until its causeKey changed.
 *
 * THE ONCE-RULE'S MEMORY IS THE CLOSED ROWS OF THE TITLE, read back, as the label row reads its marker comment, so the ledger is not touched:
 * exactly one closed row of the title is a cause asked once, two is a cause asked again, and a third is never filed. A row of the title
 * that is OPEN, in any state, is the question already on the board, so nothing is filed. One `--state all` search per tick for a key still
 * emitted; the title is the key, so the hits are filtered to an exact match (a search is a phrase, not an equality).
 *
 * FAILS LOUD and is retried next tick: a `gh` refusal is a `COULD NOT ASK AGAIN` line, never a throw into the tick.
 *
 * @returns the number of the row it filed, or `null` when it filed none
 */
function reaskFiledRow({ title, key, place }: { title: string; key: string; place: (run: (args: string[]) => string) => number | null; },
  { run, log, ask }: { run: (args: string[]) => string; log: (line: string) => void; ask: Asker; }): number | null {
  try {
    const titled = rowsTitled(title, run);
    if (titled.length !== 1 || titled[0].state !== "CLOSED") return null;
    const [closed] = titled;
    const elapsed = ask.now() - Date.parse(String(closed.closedAt));
    if (!(elapsed >= REASK_AFTER_MS)) return null;
    const row = place(run);
    log(`ASKED AGAIN ${row === null ? "(row not numbered)" : `#${row}`} -> ${ESCALATION_LABEL} (${key}: #${closed.number} closed ${Math.round(elapsed / 60_000)} minutes ago, cause still true)\n`);
    if (row !== null) ask.post(row, filedReaskComment({ key, closed: closed.number, elapsedMs: elapsed }));
    return row;
  } catch (err: any) {
    log(`COULD NOT ASK AGAIN (${key}): ${String(err?.message ?? err).split("\n")[0].slice(0, 90)}\n`);
    return null;
  }
}

/**
 * Every row of `title`, open or closed, WITHOUT a search (#5074: `--state all --search` was sent as a GitHub SEARCH, whose allowance the installation spent).
 * A filed stuck-cause row is born {@link PARKED_LABEL} and is closed still carrying it ({@link closeAnsweredRow}), so the closed rows are the newest
 * closed parked ones; an OPEN row of the title is any open parked one, or one of the newest open rows (it may have left `parked`). A title older than
 * both windows is not seen, which for the closed side means "not asked again" and for the open side a duplicate: the price of no search, said here.
 * A read that fails THROWS, so the caller reports it and never takes it for "no row".
 */
function rowsTitled(title: string, run: (args: string[]) => string): { number: number; title: string; state: string; closedAt: string | null; }[] {
  const closed = readRowsByLabel({ label: PARKED_LABEL, state: "CLOSED", select: "number title closedAt", newest: TITLED_READ_NEWEST, run });
  const parked = readRowsByLabel({ label: PARKED_LABEL, state: "OPEN", select: "number title", run });
  const newest: { number: number; title: string; }[] = JSON.parse(readUnlessRefused({ what: `the ${TITLED_READ_NEWEST} newest open rows`, run,
    read: () => JSON.stringify(rows().openRowsOf({ limit: TITLED_READ_NEWEST, fields: "number,title", run })) }));
  const open = new Map([...parked, ...newest].map((row) => [row.number, row]));
  return [...closed.map((row) => ({ ...row, state: "CLOSED" })), ...[...open.values()].map((row) => ({ ...row, state: "OPEN", closedAt: null }))]
    .filter((row) => row.title === title);
}

/** The comment the once-more row carries: which row asked before, and that this is the last time the tick asks about this key. */
const filedReaskComment = ({ key, closed, elapsedMs }: { key: string; closed: number; elapsedMs: number; }) => `${reaskMarker(key)}\n**Asked once more.** `
  + `#${closed} asked about the cause \`${key}\` and was closed ${Math.round(elapsedMs / 60_000)} minutes ago; the cause is still true. `
  + `Removing \`${ESCALATION_LABEL}\` is the answer, and the tick does not file this cause a third time.\n`;

/** The comment a filed stuck-cause row is closed with: which cause it asked about, and what happens if that cause is still true. */
const answeredComment = (key: string) => `**Answered: \`${ESCALATION_LABEL}\` was removed, so the tick closes this row.** It asked about the cause \`${key}\`. `
  + "Removing the label is the answer, and a row that waits on nothing is not left open. If the cause is still true "
  + `${REASK_AFTER_MS / 60_000} minutes after this, the tick files the row once more; after that it stays quiet until its key changes.\n`;

/**
 * What the escalation needs from outside: write a comment, and read the session's state. Injected so a test reaches neither `gh` nor herdr.
 */
export type Asker = { post: (row: number, body: string) => void, stateOf: (session: string) => string, now: () => number };

/** How long a cleared cause that is still true waits before it is asked about once more (#3874). */
export const REASK_AFTER_MS = 60 * 60_000;

/**
 * Write the escalation's question UNLESS it is already on the row, unanswered by a label (#3874, review of #328). The comment goes first so a label never stands
 * bare, which means a label that then FAILS leaves a comment and no ledger record, and the next tick retries: without this it posted the same question again
 * every tick the label kept failing. The row is the state, so the retry reads it: a marker comment newer than the label's last event is a question
 * that was written and not yet labelled, and only the label is owed.
 */
function askOnce({ row, key }: { row: number; key: string; }, { run, ask }: { run: (args: string[]) => string; ask: Asker; }) {
  const waiting = commentAwaitsLabel(rowComments(row, escalationMarker(key), run), lastLabelEvent(row, run));
  if (!waiting) ask.post(row, escalationComment(key, ask.stateOf(sessionOfKey(key))));
}

/**
 * The comment an escalation leaves on its row, so that whoever reads `answer:ceo` finds what is asked there (#3874).
 * @param key the cause key the escalation is about
 * @param state the target session's state at this moment
 */
function escalationComment(key: string, state: string) {
  const session = sessionOfKey(key);
  return `${escalationMarker(key)}\n**Stuck: the tick is asking \`ceo\` about this row.** The cause \`${key}\` was delivered ${MAX_DELIVERIES} times and is still true, and `
    + `no session has acted on it. \`${session}\` is ${state} as this is written.\n\n`
    + `\`ceo\` can answer it: say what should happen to this cause, then remove \`${ESCALATION_LABEL}\`. If the cause is still true `
    + `${REASK_AFTER_MS / 60_000} minutes after that, the tick asks once more.\n`;
}

/** The first escalation's marker: with {@link commentAwaitsLabel}, how a retry after a failed label knows the question is already on the row. */
const escalationMarker = (key: string) => `<!-- stuck-escalation: ${key} -->`;

/**
 * Ask once more about a cause whose `answer:ceo` was REMOVED and which is still true an hour later (#3874). Removal is an answer, so an
 * unchanged cause stays quiet for that hour; after it, the answer has not changed what the cause measures, and silence for good is the
 * defect (#3289: 30 `STUCK` lines, 31 `ALREADY ESCALATED`, nobody asked). The row is the state, so nothing here touches the ledger: the label's last
 * event says when it came off, and a comment carrying {@link reaskMarker} says it was already re-asked. Two reads, the second only once the
 * first says it is due. FAILS LOUD and is retried next tick. A comment that lands before a label that does not is retried as the LABEL alone
 * ({@link commentAwaitsLabel}: the marker is newer than the removal), never a second comment.
 *
 * @returns whether the cause was asked again
 */
function reaskCleared({ row, key }: { row: number; key: string; }, { run, log, ask }: { run: (args: string[]) => string; log: (line: string) => void; ask: Asker; }): boolean {
  try {
    const removed = labelRemoval(row, run);
    if (removed === null || ask.now() - removed.at < REASK_AFTER_MS) return false;
    const comments = rowComments(row, reaskMarker(key), run);
    const waiting = commentAwaitsLabel(comments, removed);
    if (!waiting && comments.some((c) => c.marked)) return false;
    const answer = comments.filter((c) => c.login === removed.by && c.at <= removed.at).pop();
    if (!waiting) ask.post(row, reaskComment({ key, removed, answer, elapsedMs: ask.now() - removed.at, state: ask.stateOf(sessionOfKey(key)) }));
    rows().addLabelToRow({ number: row, label: ESCALATION_LABEL, run });
    log(`ASKED AGAIN #${row} -> ${ESCALATION_LABEL} (${key}: label removed ${Math.round((ask.now() - removed.at) / 60_000)} minutes ago, cause still true)\n`);
    return true;
  } catch (err: any) {
    log(`COULD NOT ASK AGAIN #${row} (${key}): ${String(err?.message ?? err).split("\n")[0].slice(0, 90)}\n`);
    return false;
  }
}

/**
 * Is there a marked comment written after the label's last event (or with no label event at all)? That is a question posted whose label never landed.
 */
const commentAwaitsLabel = (comments: { at: number; marked: boolean; }[], last: { at: number; } | null) => comments.some((c) => c.marked && (last === null || c.at > last.at));

/**
 * The re-ask: elapsed time, who removed the label and the comment they most likely answered with (their last before the removal), by id.
 */
function reaskComment({ key, removed, answer, elapsedMs, state }: { key: string; removed: { at: number; by: string; }; answer?: { id: number; }; elapsedMs: number; state: string; }) {
  const earlier = answer === undefined ? `no comment of theirs came before it` : `their earlier answer is comment ${answer.id}`;
  return `${reaskMarker(key)}\n**Asked again: the cause is still true.** \`${ESCALATION_LABEL}\` was removed by @${removed.by} `
    + `${Math.round(elapsedMs / 60_000)} minutes ago (${new Date(removed.at).toISOString()}); ${earlier}. `
    + `The cause \`${key}\` was delivered ${MAX_DELIVERIES} times, no session has acted on it, and \`${sessionOfKey(key)}\` is ${state} now.\n\n`
    + "If that answer was meant for this, say what happens next and remove the label again; this is asked once.\n";
}

/** The session a cause key opens with; `engineers` is the pool and is no session. */
const sessionOfKey = (key: string) => key.split("/")[0];

/** The comment's marker for a cause's re-ask: its presence on the row is how "once" is read back, with no ledger line. */
const reaskMarker = (key: string) => `<!-- stuck-reask: ${key} -->`;

export type SpareWorktree = { path: string, clean: boolean | "unknown", merge: "merged" | "not-merged" | "unknown" };
