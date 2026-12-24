/**
 * The filed row a stuck cause in another repository is put in the primary's tracker as: its wording, its board placement, its closing once answered, and its ask-again once more.
 */
import { readRowsByLabel, readUnlessRefused } from "../../ticket-port/rows-by-label.ts";
import { rows } from "../../plugins/rows.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { REPO } from "../../project/project-identity.ts";
import { ANSWER_PREFIX } from "../../holds/waiting-condition.ts";
import { PARKED_LABEL } from "../../holds/wait-condition.ts";
import { OUT_OF_RELEASE_LABEL } from "../../project/project-vocabulary.ts";
import { firstLine } from "../../agents/herdr-agents.ts";
import { attempt } from "../../lib/attempt.ts";
import { MAX_DELIVERIES } from "../fyi-delivery-and-limits.ts";
import { ESCALATION_LABEL, REASK_AFTER_MS, causeKindOf, reaskMarker, type Asker } from "./stuck-cause-keys.ts";

/** A Project board a row is put on: `gh project item-add <number> --owner <owner>`. */
export type Board = { owner: string; number: number; };

/** The board of the tracker `gh issue create` files into (the primary's, #4727), or `null` when the declaration lists none for it. */
export const primaryBoard = (): Board | null => homeProjectDeclaration().tracker.find((tracker) => tracker.repo === REPO)?.board ?? null;

/** The Status a filed stuck-cause row sits at: `parked` is decided-not-to-do-now, which the board reads as Backlog (`row-file`'s `boardingFor`). */
const FILED_STATUS = "Backlog";

/**
 * The labels a stuck-cause row is BORN with (#4727), in one `issue create` so no reader sees it between states: the wait (`answer:ceo`, which
 * removing is the answer), the one state label (`parked`: the org counts a row in exactly one state, #3942) and the release declaration
 * (`out-of-release`: the primary has no milestone for a row the tick files, and a row with neither is the state `board-data` forbids).
 */
const FILED_STUCK_ROW_LABELS = [ESCALATION_LABEL, PARKED_LABEL, OUT_OF_RELEASE_LABEL];

/**
 * File the row `ceo` reads for a stuck cause in another repository, once: an OPEN `answer:ceo` issue already titled for `ref` is the
 * row (the ledger could not be written, or another tick got there first), so a second is not filed and nothing is written to it.
 *
 * THE ROW IS BORN IN A STATE (#4727): {@link FILED_STUCK_ROW_LABELS} in the create, and the board add as part of filing rather than a repair
 * after it. Born with only `answer:ceo` it had no state label, no declaration and no board item, so `row-off-board` and
 * `row-without-exactly-one-state` fired on it within 20 minutes (#4716) and cost `product-manager` two wakes.
 *
 * @param given the row's subject, its repository, its cause key and the board it goes on.
 * @param given.ref the subject the row is about, as it is mentioned.
 * @param given.repo the repository the cause is in.
 * @param given.key the cause key.
 * @param given.board the board the row is put on, or `null` when none is declared.
 * @param run the seam `gh` calls run through.
 * @returns the row's number, or `null` when `gh` printed none (so nothing could be boarded)
 */
export function fileRepositoryRow({ ref, repo, key, board }: { ref: string; repo: string; key: string; board: Board | null; }, run: (args: string[]) => string): number | null {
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
 * Put a filed row on the board at {@link FILED_STATUS}: the add, then the Status, the order `row-file`'s `boardAndVerify` keeps (an item with no
 * Status is a card nobody can place). It throws, naming the row FIRST because `escalateStuck` cuts the line it logs at 90 characters, because a row
 * filed and left off the board is the defect this exists to end and the next tick's title dedupe will find it and write nothing: the failure is
 * read once, here, in the tick log.
 * @param given the row's URL and number.
 * @param given.url the row's URL on the code host.
 * @param given.number the row's number, named first in the error.
 * @param board the board the row is put on, or `null` when none is declared.
 * @param run the seam `gh` calls run through.
 */
function boardFiledRow({ url, number }: { url: string; number: number; }, board: Board | null, run: (args: string[]) => string): void {
  if (board === null) throw new Error(`#${number} filed but OFF THE BOARD: no board declared`);
  addToBoard({ url, number, board, run });
}

function addToBoard({ url, number, board, run }: { url: string; number: number; board: Board; run: (args: string[]) => string; }): void {
  try {
    rows().addRowToProject({ owner: board.owner, projectNumber: board.number, url, run });
    rows().setProjectStatus({ owner: board.owner, projectNumber: board.number, url, status: FILED_STATUS, run });
  } catch (err: any) {
    throw new Error(`#${number} filed but OFF THE BOARD: ${firstLine(err, 120)}`, { cause: err });
  }
}

/**
 * The title and body of the row filed for a stuck cause in another repository, worded for WHAT IS STUCK (a11ign/a11ign#4360): only a
 * `trunk-red` cause says `main` is red. A `pr-checks-failing` cause is a pull request that may be waiting on something, so the question
 * it asks is that, not whether trunk is red (`ceo` spent a read proving a lab `main` green for a title that said otherwise); any other
 * kind is worded by its own name. The title is the dedupe key, so each kind keeps its own.
 * @param given the row's subject, its repository and its cause key.
 * @param given.ref the subject the row is about, as it is mentioned.
 * @param given.repo the repository the cause is in.
 * @param given.key the cause key, whose kind words the row.
 */
export function stuckRowWording({ ref, repo, key }: { ref: string; repo: string; key: string; }): { title: string; body: string; } {
  const kind = causeKindOf(key);
  const offered = `A \`${kind}\` order for \`${repo}\` was offered ${MAX_DELIVERIES} times and is still true (\`${key}\`), so it is `
    + "escalated here, the one place `ceo` reads for a repository whose pull requests are not in this tracker (#3086).\n\n";
  const answer = `Removing \`${ESCALATION_LABEL}\` is the answer.\n`;
  if (kind === "trunk-red") return trunkRedWording({ ref, repo, offered, answer });
  if (kind === "pr-checks-failing") return pullRequestRedWording({ ref, repo, offered, answer });
  return otherCauseWording({ ref, repo, kind, offered, answer });
}

type WordingParts = { ref: string; repo: string; offered: string; answer: string; };

function trunkRedWording({ ref, repo, offered, answer }: WordingParts): { title: string; body: string; } {
  return {
    title: `Stuck trunk-red: ${ref} -- \`main\` of ${repo} is red and nothing has fixed it`,
    body: `${offered}Fix \`main\` of ${repo}, or say why it should stay red. ${answer}`,
  };
}

function pullRequestRedWording({ ref, repo, offered, answer }: WordingParts): { title: string; body: string; } {
  return {
    title: `Stuck pr-checks-failing: ${ref} -- a pull request of ${repo} is red and nothing has fixed it`,
    body: `${offered}The stuck thing is the pull request ${ref}, not \`main\` of ${repo}. The question is whether it is waiting on something `
      + `(another row, a native chain, a review), not whether trunk is red: read the pull request before touching trunk. ${answer}`,
  };
}

function otherCauseWording({ ref, repo, kind, offered, answer }: WordingParts & { kind: string; }): { title: string; body: string; } {
  return {
    title: `Stuck ${kind}: ${ref} -- a \`${kind}\` cause for ${repo} is stuck and nothing has answered it`,
    body: `${offered}Say what the \`${kind}\` cause is waiting on, or clear it. ${answer}`,
  };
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
 * @param given the filed row's title and the cause key it asked about.
 * @param given.title the title the filed row was given.
 * @param given.key the cause key it asked about.
 * @param seams the seams `gh` and the log go through.
 * @param seams.run the seam `gh` calls run through.
 * @param seams.log the seam a line is said through.
 * @returns the rows it closed
 */
export function closeAnsweredRow({ title, key }: { title: string; key: string; }, { run, log }: { run: (args: string[]) => string; log: (line: string) => void; }): number[] {
  const closed: number[] = [];
  const done = attempt(() => closeParkedRows({ title, key, run, log, closed }));
  if (!done.ok) log(`COULD NOT CLOSE ANSWERED ROW (${key}): ${String((done.error as any)?.message ?? done.error).split("\n")[0].slice(0, 90)}\n`);
  return closed;
}

function closeParkedRows({ title, key, run, log, closed }: { title: string; key: string; run: (args: string[]) => string; log: (line: string) => void; closed: number[]; }): void {
  const filed = openParkedRows(run).filter((row) => row.title === title);
  if (filed.some((row) => row.labels.some((label) => label.name.startsWith(ANSWER_PREFIX)))) return;
  for (const row of filed) {
    closed.push(closeFiledRow({ row, key, run, log }));
  }
}

function openParkedRows(run: (args: string[]) => string): { number: number; title: string; labels: { name: string; }[]; }[] {
  return readRowsByLabel({ label: PARKED_LABEL, state: "OPEN", select: "number title labels(first:50){nodes{name}}", run })
    .map((row) => ({ number: row.number, title: row.title, labels: row.labels.nodes }));
}

function closeFiledRow({ row, key, run, log }: { row: { number: number; }; key: string; run: (args: string[]) => string; log: (line: string) => void; }): number {
  rows().closeHomeRowWithComment({ number: row.number, comment: answeredComment(key), run });
  log(`ANSWERED #${row.number} (${key}) -- ${ESCALATION_LABEL} was removed, so the row is closed\n`);
  return row.number;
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
 * @param given the filed row's title and cause key, and where the row lands.
 * @param given.title the title the row is matched by.
 * @param given.key the cause key it asks about.
 * @param given.place places the row, returning its number or `null`.
 * @param seams the seams `gh` and the log go through, and the asker.
 * @param seams.run the seam `gh` calls run through.
 * @param seams.log the seam a line is said through.
 * @param seams.ask the asker that posts the question.
 * @returns the number of the row it filed, or `null` when it filed none
 */
export function reaskFiledRow({ title, key, place }: { title: string; key: string; place: (run: (args: string[]) => string) => number | null; },
  { run, log, ask }: { run: (args: string[]) => string; log: (line: string) => void; ask: Asker; }): number | null {
  try {
    return askAgainIfDue({ title, key, place }, { run, log, ask });
  } catch (err: any) {
    log(`COULD NOT ASK AGAIN (${key}): ${String(err?.message ?? err).split("\n")[0].slice(0, 90)}\n`);
    return null;
  }
}

function askAgainIfDue({ title, key, place }: { title: string; key: string; place: (run: (args: string[]) => string) => number | null; },
  { run, log, ask }: { run: (args: string[]) => string; log: (line: string) => void; ask: Asker; }): number | null {
  const due = closedRowDue(title, run, ask);
  if (due === null) return null;
  const row = place(run);
  log(`ASKED AGAIN ${row === null ? "(row not numbered)" : `#${row}`} -> ${ESCALATION_LABEL} (${key}: #${due.closed.number} closed ${Math.round(due.elapsed / 60_000)} minutes ago, cause still true)\n`);
  if (row !== null) ask.post(row, filedReaskComment({ key, closed: due.closed.number, elapsedMs: due.elapsed }));
  return row;
}

function closedRowDue(title: string, run: (args: string[]) => string, ask: Asker): { closed: { number: number; }; elapsed: number; } | null {
  const titled = rowsTitled(title, run);
  if (titled.length !== 1 || titled[0].state !== "CLOSED") return null;
  const [closed] = titled;
  const elapsed = ask.now() - Date.parse(String(closed.closedAt));
  return elapsed >= REASK_AFTER_MS ? { closed, elapsed } : null;
}

/**
 * Every row of `title`, open or closed, WITHOUT a search (#5074: `--state all --search` was sent as a GitHub SEARCH, whose allowance the installation spent).
 * A filed stuck-cause row is born {@link PARKED_LABEL} and is closed still carrying it ({@link closeAnsweredRow}), so the closed rows are the newest
 * closed parked ones; an OPEN row of the title is any open parked one, or one of the newest open rows (it may have left `parked`). A title older than
 * both windows is not seen, which for the closed side means "not asked again" and for the open side a duplicate: the price of no search, said here.
 * A read that fails THROWS, so the caller reports it and never takes it for "no row".
 * @param title the title every row is matched by.
 * @param run the seam `gh` calls run through.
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

/**
 * The comment the once-more row carries: which row asked before, and that this is the last time the tick asks about this key.
 * @param given the cause key, the row that asked before, and the time since it was closed.
 * @param given.key the cause key.
 * @param given.closed the number of the row that asked before.
 * @param given.elapsedMs the time since that row was closed, in ms.
 */
const filedReaskComment = ({ key, closed, elapsedMs }: { key: string; closed: number; elapsedMs: number; }) => `${reaskMarker(key)}\n**Asked once more.** `
  + `#${closed} asked about the cause \`${key}\` and was closed ${Math.round(elapsedMs / 60_000)} minutes ago; the cause is still true. `
  + `Removing \`${ESCALATION_LABEL}\` is the answer, and the tick does not file this cause a third time.\n`;

/**
 * The comment a filed stuck-cause row is closed with: which cause it asked about, and what happens if that cause is still true.
 * @param key the cause key the row asked about.
 */
const answeredComment = (key: string) => `**Answered: \`${ESCALATION_LABEL}\` was removed, so the tick closes this row.** It asked about the cause \`${key}\`. `
  + "Removing the label is the answer, and a row that waits on nothing is not left open. If the cause is still true "
  + `${REASK_AFTER_MS / 60_000} minutes after this, the tick files the row once more; after that it stays quiet until its key changes.\n`;
