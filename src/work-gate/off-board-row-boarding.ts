/**
 * The gate boards a row that is off Project 1 when its one state label names a Status: the write goes through the ticket port, then the row says so. The rows it
 * cannot board stay in the order, which is how `product-manager` is still woken for them (agent-org#490).
 */
import { READY_LABEL, CLAIM_LABEL } from "../claims/claim-labels.ts";
import { BACKLOG_LABEL, OUT_OF_RELEASE_LABEL } from "../project/project-vocabulary.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "../board/board-snapshot-scope.ts";
import { withBoardSnapshot } from "../board/board-snapshot.ts";
import type { TicketPort, TicketState } from "../ticket-port/port.types.ts";
import { githubTicketAdapter, TRACKER } from "../ticket-port/github-adapter.ts";
import { rows } from "../plugins/rows.ts";
import { defaultRun, repositoryNow } from "./reads/read-memo-and-exit.ts";
import { EPIC_LABEL } from "./causes/rows-epics.ts";
import { rowsOffBoard } from "./causes/rows-off-board.ts";
import type { BoardFacts } from "./rows-off-board.types.ts";
import { labelsOf } from "./vocabulary.ts";
import type { BoardedState, BoardedRowSeams, BoardWriteOutcome, BoardWriteSeams, FactBoarding, FactsBoarding, OffBoardSeams, RecordBoardingSeams, RefusedBoardingSeams } from "./off-board-row-boarding.types.ts";

/** agent-org#490: where the switch for `settleOffBoardRows` is read; `off` restores the order as it was. */
export const ROW_OFF_BOARD_SWITCH_ENV = "A11IGN_ROW_OFF_BOARD_BY_GATE";

/**
 * The port's state is the label's name for these three, so the state is read from the vocabulary and not spelled again here.
 */
const BOARDED_STATE_OF_LABEL: Readonly<Record<string, BoardedState>> = Object.freeze({
  [READY_LABEL]: { state: READY_LABEL as TicketState, status: "Ready" },
  [BACKLOG_LABEL]: { state: BACKLOG_LABEL as TicketState, status: "Backlog" },
  [CLAIM_LABEL]: { state: CLAIM_LABEL as TicketState, status: "In progress" },
});

/** The port's own state labels (`ready`, `backlog`, `in-progress`, `parked`): a row carrying two of them is one the port would strip a label from. */
const PORT_STATE_LABELS: readonly string[] = [READY_LABEL, BACKLOG_LABEL, CLAIM_LABEL, "parked"];

/**
 * A row's release declaration, by `row-file`'s rule: a milestone, or the `out-of-release` label.
 *
 * @param row the open row
 */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function that answers yes or no reads as a fact about the row; the question word would only lengthen a name used in three places
const declaresRelease = (row: any): boolean => Boolean(row?.milestone) || labelsOf(row).includes(OUT_OF_RELEASE_LABEL);

/**
 * agent-org#490 (Phase 1 of a11ign/a11ign#4505): A ROW OFF PROJECT 1 WHOSE LABEL NAMES A STATUS IS BOARDED BY THE GATE, AND A MANAGER IS WOKEN ONLY FOR THE REST.
 *
 * The cause's own declaration says the gate has already read each row's Project membership and named the absent ones; what was left for `product-manager` was boarding
 * each at the Status its label says (`ready` -> Ready, `backlog` -> Backlog, `in-progress` -> In progress). That is a lookup, so the gate does it, through the ticket
 * port's `changeState` -- the one call that sets the state and the board Status -- and says so on the row with one `postDecision`, so who boarded it is on its timeline.
 *
 * WHAT IS BOARDED, AND WHAT IS NOT. A row is boarded only when it is provably off the board and past the grace (`rowsOffBoard`), was read in this tick's open rows, and
 * carries EXACTLY ONE of the port's state labels, which is one of those three. Everything else is left in the facts and so in the order, as today: a row with no label
 * that names a Status, one with two (the port would remove one of them: that is a decision about the row and not a lookup), an `epic` (boarded by `row-file --board`,
 * at Backlog, #4456), and one whose write failed. EVERY DOUBT IS A WAKE, as #491 did it.
 *
 * NO RELEASE IS DECLARED BY THE GATE. Which release a row belongs to is the filer's choice between a milestone and `out-of-release`, and the port has no milestone write,
 * so no rule here is mechanical. A row the gate boarded that still declares none comes back marked `boardedAs`: it is on the board now, and the order asks for the
 * declaration only, once (next tick the row is not off the board, so the set has changed and nothing returns).
 *
 * THE SWITCH: `A11IGN_ROW_OFF_BOARD_BY_GATE=off` in the tick's environment returns the facts untouched, with no write and no port asked, and the order is today's.
 * The one-line revert in code is the call site in `main`: `offBoard: settleOffBoardRows(offBoard, ...)` back to `offBoard,` in `decideArgs`. Live cutover, no shadow phase.
 *
 * @param facts `readRowsOffBoard`'s result; `null` (could not ask) is returned as it is
 * @param seams the rows open this tick, the environment, the log, the clock and the port the boarding is made through
 * @param seams.openRows the rows open this tick, whose labels a boarded row's state is read from
 * @param seams.portFor the ticket port of one tracker, by `owner/name`, whose `changeState` ADDS a row that is not
 *   on the board: the only way this function reaches a tracker
 * @param seams.env the environment the switch is read from
 * @param seams.log where each boarding, or a write that failed, is said
 * @param seams.now the clock the record's run id is stamped with
 * @param seams.scope the tracker scope the port and the record are asked for
 * @returns the facts the order is made from: every one not boarded, and each boarded row that declares no release
 */
export function settleOffBoardRows(facts: BoardFacts[] | null, { openRows, portFor, env: environment = process.env, log = (line) => process.stderr.write(line), now = Date.now(), scope = repositoryNow() }: OffBoardSeams): BoardFacts[] | null {
  if (facts === null || environment[ROW_OFF_BOARD_SWITCH_ENV] === "off") return facts;
  const absent = new Set(rowsOffBoard(facts, now).map((row) => row.number));
  if (absent.size === 0) return facts;
  const rows = new Map(openRows.map((row) => [Number(row.number), row]));
  return leftAfterBoarding({ facts, absent, rows, portFor, scope, log, now });
}

function leftAfterBoarding({ facts, absent, rows, portFor, scope, log, now }: FactsBoarding): BoardFacts[] {
  const left: BoardFacts[] = [];
  for (const fact of facts) left.push(...boardOrKeep({ fact, absent, rows, portFor, scope, log, now }));
  return left;
}

function boardOrKeep({ fact, absent, rows, portFor, scope, log, now }: FactBoarding): BoardFacts[] {
  const row = absent.has(fact.number) ? rows.get(fact.number) : undefined;
  const named = row === undefined ? null : statusNamedBy(row);
  if (row === undefined || named === null) return [fact];
  return boardedOrLeft({ fact, row, named, portFor, scope, log, now });
}

/**
 * ONE FACT'S BOARDING, the write first and the record after: a comment for a row that was not boarded would say what is not so. A refused write is said and the fact stays in the
 * order; a boarded row that declares no release stays in the order with its boarding, and one that declares one leaves it.
 *
 * @param seams the fact, its row and the boarding's readings
 * @param seams.fact the fact being boarded
 * @param seams.row the open row the fact names
 * @param seams.named the state and Status the row's labels name
 * @param seams.portFor the ticket port of the tracker the boarding is made through
 * @param seams.scope the tracker scope the port is asked for
 * @param seams.log where a refusal or a boarding is said
 * @param seams.now the clock the record's run id is stamped with
 * @returns the fact(s) that stay in the order: the fact when the write was refused, the boarded fact when no release is declared, and none otherwise
 */
function boardedOrLeft({ fact, row, named, portFor, scope, log, now }: BoardedRowSeams): BoardFacts[] {
  const ref = { tracker: TRACKER, scope, id: fact.number };
  const boarded = boardWrite({ ref, named, portFor, scope });
  if (boarded.refused) {
    sayRefusedBoarding({ fact, named, err: boarded.err, log });
    return [fact];
  }
  const recorded = recordBoarding({ row, ref, status: named.status, portFor, scope, now });
  log(`row-off-board: boarded #${fact.number} at ${named.status}${recorded}${declaresRelease(row) ? " -- no order" : " -- no release declared, the order asks for it"}.\n`);
  return declaresRelease(row) ? [] : [{ ...fact, boardedAs: named.status }];
}

function sayRefusedBoarding({ fact, named, err, log }: RefusedBoardingSeams): void {
  log(`row-off-board: COULD NOT BOARD #${fact.number} at ${named.status} (${String((err as any)?.message ?? err).split("\n", 1)[0].slice(0, 160)}) -- it stays in the order.\n`);
}

/**
 * The write that boards the row: the row's state is set through the port, which adds it to the project first.
 * THE WRITE FIRST, THE RECORD AFTER: a comment for a row that was not boarded would say what is not so.
 *
 * @param seams the row's reference, the state it is boarded at and the port the write is made through
 * @param seams.ref the row's reference on the project
 * @param seams.named the state and Status the row's labels name
 * @param seams.portFor the ticket port of the tracker the write is made through
 * @param seams.scope the tracker scope the port is asked for
 * @returns whether the write was refused, and the refusal when it was
 */
function boardWrite({ ref, named, portFor, scope }: BoardWriteSeams): BoardWriteOutcome {
  try {
    portFor(scope).changeState(ref, { state: named.state });
    return { refused: false };
  } catch (error) {
    return { refused: true, err: error };
  }
}

/**
 * The record comment of a boarded row: what the row had no item for and where it was added, and what is said when the comment could not be written.
 *
 * @param seams the row, its reference and the port the comment is posted through
 * @param seams.row the open row the fact names
 * @param seams.ref the row's reference on the project
 * @param seams.status the Status the row was added at
 * @param seams.portFor the ticket port of the tracker the comment is posted through
 * @param seams.scope the tracker scope the port is asked for
 * @param seams.now the clock the record's run id is stamped with
 * @returns what is said after the Status on the boarded line, empty when the record was written
 */
function recordBoarding({ row, ref, status, portFor, scope, now }: RecordBoardingSeams): string {
  try {
    portFor(scope).postDecision(ref, { role: "work-gate", runId: `tick-${now}`, kind: "row-off-board", text:
      `**work-gate, row-off-board:** this row had no item on Project ${PROJECT_NUMBER}. It was added at **${status}**, the Status its state label says (agent-org#490). `
      + "The gate declares no release: " + (declaresRelease(row) ? "this row already declares one." : "this row declares none, and `product-manager` is asked for it.") });
    return "";
  } catch (error) {
    return `, COULD NOT RECORD IT ON THE ROW (${String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, 120)})`;
  }
}

/**
 * @param row the open row
 * @returns the state and Status a row's labels name, or `null` for a row that is not a lookup: none, two, `parked` beside one, or an `epic`
 */
function statusNamedBy(row: any): BoardedState | null {
  const labels = labelsOf(row);
  if (labels.includes(EPIC_LABEL)) return null;
  const states = PORT_STATE_LABELS.filter((label) => labels.includes(label));
  return states.length === 1 ? BOARDED_STATE_OF_LABEL[states[0]] ?? null : null;
}

/**
 * The ticket port of the repository `scope` names, for a write that BOARDS: the adapter's own `changeState` sets the Status with `project item-edit`, which refuses a row that
 * is not an item of the project, so this one adds the item first (`row-file`'s order: `item-add`, then the Status). The Status move keeps the board snapshot guard
 * (#399, #1275) scoped to the one row, as `moveProjectStatus` does for a claim, so a refused snapshot refuses the move and the add before it.
 */
export const boardingPortOf = (scope: string): TicketPort => githubTicketAdapter({ run: defaultRun, scope, moveStatus: (id, statusName) => {
  const url = `https://github.com/${scope}/issues/${id}`;
  withBoardSnapshot(() => addRowAtStatus(url, statusName), { run: defaultRun, log: (line) => process.stderr.write(`${line}\n`), excludeIssueNumber: id, touches: id });
} });

function addRowAtStatus(url: string, statusName: string): void {
  rows().addRowToProject({ owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, url, run: defaultRun });
  setStatusOfAddedRow(url, statusName);
}

function setStatusOfAddedRow(url: string, statusName: string): void {
  try {
    rows().setProjectStatus({ owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, url, status: statusName, run: defaultRun });
  } catch (error) {
    throw new Error(`the row was ADDED to Project ${PROJECT_NUMBER} but its Status could not be set (${String((error as any)?.message ?? error).split("\n", 1)[0].slice(0, 120)}); it is on the board with no Status`, { cause: error });
  }
}
