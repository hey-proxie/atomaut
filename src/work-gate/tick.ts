import { join } from "node:path";
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { TicketPort } from "../ticket-port/port.types.ts";
import { githubTicketAdapter, TRACKER } from "../ticket-port/github-adapter.ts";
import { readJsonObject } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../claims/claim-stall.ts";
import { classAndKeyOf as orgHealthClassAndKey } from "./org-health-suppression.ts";
import { TABLE_ROW as STANDING_ROW } from "../board/board-truth-audit.ts";
import { familyMember, undeclaredFamilyKey } from "../pulls/arm-pr-program.ts";
import { defaultRun, holdTickBudget, isGateProcess, repositoryNow, restReadsOfTick } from "./reads/read-memo-and-exit.ts";
import { readClosedClaimedRows } from "./causes/rows-claims-closed.ts";
import { readChairmanPriority } from "./causes/rows-offer.ts";
import { REVIEWER_STATE_DIR, labelsOf } from "./vocabulary.ts";
import { cutBackFirst, tickReadingLines } from "./tick/tick-decisions-and-flags.ts";
import { isRestConditionalOn, tickBudget } from "../gh/gh-conditional.ts";
import type { KeyedClosedClaimedRow } from "./rows-claims-closed.types.ts";
import type { AgentListing, GhRun, GhRunInRepository, LineSink } from "./index.types.ts";
import type { ClosedClaimsRead, ClosedRowsOfTracker, OverdueListWrite, OverdueListWriteOrKeep, OverdueSettleOptions, RefusedOverdueOrder, TrackerMember, UnreadTrackerInput, WriteChangedListsInput } from "./tick.types.ts";
export { boardingPortOf, ROW_OFF_BOARD_SWITCH_ENV } from "./off-board-row-boarding.ts";

/**
 * EACH TICK IS ITS OWN PROCESS, so import time is the start of the tick and `exit` is its end (`process.exit` paths included). Held at import and not in
 * `main`, which lives in `work-gate.ts`; the flag is read once here, so a change lands on the next tick and never mid-tick.
 */
export function holdBudgetForThisTick(): void {
  if (!isRestConditionalOn() || !isGateProcess()) return;
  holdTickBudget(cutBackFirst(tickBudget));
  process.on("exit", () => process.stderr.write(`${tickReadingLines(tickBudget, restReadsOfTick()).join("\n")}\n`));
}
holdBudgetForThisTick();

/**
 * #3535: A CLOSED ROW'S CLAIM, ASKED ONLY WHEN HERDR LISTS A PER-ROW INSTANCE, FOR THOSE INSTANCES' ROWS. The row that closed is in none of the open lists, and the thing
 * to stop is a `worker-<n>` that only herdr can see. So herdr is read FIRST (a local spawn, once) and the `gh` call is made only when it lists one: a tick of an org
 * running no instance pays no call, and the others pay one, asked inside the follow-ups' wave so its wall time overlaps theirs (`GH_READS.conditionalOnListedWorker`).
 *
 * THREE ANSWERS, NEVER TWO: `null` is NOT ASKED (herdr listed no instance), `{ rows: null }` is ASKED OR NEEDED AND UNREAD (the call was refused, or herdr could not
 * be read, so whether an instance exists is unknown), and `{ rows }` is the closed rows read. The listing rides along because the interrupt is decided from it. One tracker's refusal does not hold another's rows: `rows` is `null` only when every read was refused.
 * @param agents herdr's own listing, or `null` when herdr could not be asked
 * @param run how a `gh` call is run
 * @param log where a label that names an undeclared tracker, or a read that was NOT read, is said
 */
export function closedClaimsWhenWorkerListed(agents: AgentListing[] | null, run: GhRunInRepository = defaultRun,
  log: LineSink = (line) => process.stderr.write(line)): ClosedClaimsRead | null {
  if (agents === null) return { rows: null, agents };
  const asked = askedTrackersOf(agents, log);
  if (asked.size === 0) return null;
  return { rows: closedRowsOfEachTracker(asked, run, log), agents };
}

function closedRowsOfEachTracker(asked: Map<string, number[]>, run: GhRunInRepository, log: LineSink): KeyedClosedClaimedRow[] | null {
  const answeredRows: KeyedClosedClaimedRow[][] = [];
  for (const [key, numbers] of asked) {
    const read = closedRowsOf({ key, numbers, many: asked.size > 1, run, log });
    if (read !== null) answeredRows.push(read);
  }
  return answeredRows.length === 0 ? null : answeredRows.flat();
}

/**
 * agent-org#757: ONE READ PER TRACKER a listed instance is of. `familyMember` names a keyed label's row and tracker (`worker-agent-org-730` is row 730 of `agent-org`), where
 * `familyNumber` is `null` for it BY DESIGN (730 alone would name the home tracker's row 730) and so asked about no row at all.
 *
 * @param agents herdr's listing of the instances
 * @param log where a label that names an undeclared tracker is said
 * @returns the rows each asked tracker holds, by tracker key
 */
function askedTrackersOf(agents: readonly AgentListing[], log: LineSink): Map<string, number[]> {
  const asked = new Map<string, number[]>();
  for (const { label } of agents) {
    const member = familyMember(label);
    if (member === null) sayUndeclaredFamily(label, log);
    else addAskedRow(asked, member);
  }
  return asked;
}

function addAskedRow(asked: Map<string, number[]>, member: TrackerMember): void {
  asked.set(member.key, [...(asked.get(member.key) ?? []), member.number]);
}

/**
 * The line a label that names a tracker the project does not declare is said with: its row was NOT read,
 * because nothing says whose row it holds.
 *
 * @param label the listed instance's label
 * @param log where the line is said
 */
function sayUndeclaredFamily(label: string, log: LineSink): void {
  const undeclared = undeclaredFamilyKey(label);
  if (undeclared !== null) log(`closed-claim: ${label} names tracker \`${undeclared}\`, which the project does not declare -- its row was NOT read (nothing says whose row it holds).\n`);
}

/**
 * The closed rows one asked tracker holds, or `null` when the read was refused, which is said here when more than one tracker was asked.
 * #948: a refused read printed its own `closed-claim: the read of <repo> was refused:` line, and this one names the same repository so the pair reads together.
 *
 * @param seams the tracker being read and the readings around it
 * @param seams.key the tracker key, `""` for the home tracker
 * @param seams.numbers the row numbers of the tracker's labelled instances
 * @param seams.many whether more than one tracker was asked, and so the UNREAD line is said
 * @param seams.run how a `gh` call is run
 * @param seams.log where the UNREAD line is said
 * @returns the rows read, or `null` when the read was refused
 */
function closedRowsOf({ key, numbers, many, run, log }: ClosedRowsOfTracker): KeyedClosedClaimedRow[] | null {
  const tracker = key === "" ? undefined : homeProjectDeclaration().tracker.find((t) => t.key === key);
  const read = tracker === undefined && key !== "" ? null : readClosedClaimedRows(numbers, { run, tracker, log });
  if (read === null) {
    sayUnreadTracker({ key, tracker, many, log });
    return null;
  }
  return read;
}

function sayUnreadTracker({ key, tracker, many, log }: UnreadTrackerInput): void {
  const named = key === "" ? repositoryNow() : tracker?.repo;
  if (many) log(`closed-claim: the closed rows of ${key === "" ? "the home tracker" : `tracker \`${key}\``} were NOT read this tick (UNREAD, which is not "no closed claim"${named === undefined ? "" : `; the cause is the \`closed-claim: the read of ${named}\` line`}).\n`);
}

/**
 * #4800: THE ROWS WHOSE `priority:chairman` IS VERIFIED -- the Ready rows AND the claimed ones. A claimed row has left `ready`, so verifying only the Ready rows
 * left a claimed chairman HOLDER out of `chairmanRows`, and `overlapVerdict` walked past it: two chairman rows over one file were both offered and the claim
 * refused the second (#4793). A claimed holder is read exactly as a Ready row is -- the newest labeller decides, and an unreadable history fails closed. The offer
 * tier and the share floor read candidate rows only, so a claimed row in the set changes nothing but what a holder is.
 * @param rows the Ready rows
 * @param openRows every open row the gate read
 * @param run the runner the chairman rows are read through, when the caller gives one
 */
export function readChairmanPriorityOfOffer(rows: any[], openRows: any[] = [], run?: GhRun) {
  const readyNumbers = new Set(rows.map((row) => Number(row.number)));
  const claimedRows = openRows.filter((row) => labelsOf(row).includes(CLAIM_LABEL) && !readyNumbers.has(Number(row.number)));
  return run === undefined ? readChairmanPriority([...rows, ...claimedRows]) : readChairmanPriority([...rows, ...claimedRows], run);
}

/** The ticket port of the repository `scope` names, through the gate's own `gh`. */
export const portOf = (scope: string): TicketPort => githubTicketAdapter({ run: defaultRun, scope });

/**
 * agent-org#491 (Phase 1 of a11ign/a11ign#4505): THE `overdue` LIST IS RECORDED AS DATA, AND A MANAGER IS WOKEN ONLY FOR A STUCK-LINK NUMBER.
 *
 * `org-health` hands `ceo` three numbers that say something is not happening (`no-merge-while-work-exists`, `red-pr-unattended`, `ready-row-refused`) and the work is
 * diagnosis. The `overdue` signal is not one of them: it is a LIST the gate has already built (each item named, its kind, its reason, how long it has been open), and
 * #4065 already classes it a digest, so `ceo` is woken for it only on a churn storm or as a digest riding another order. The list is what it is whether or not a seat reads it.
 *
 * THE LIST IS WRITTEN, ONCE PER CHANGE, ON THE STANDING ROW (`STANDING_ROW`, #928: the row every `org-health` prompt already says to write on) as one `postDecision` through the
 * ticket port, and the order is dropped. WHAT "A CHANGE" IS is the key the order already carries (`overdue@<kind#n:reason,...>`, sorted: `normalisedKey`), so a merge, a close or a
 * new item moves it and a clock that only ticks does not. THE LAST KEY WRITTEN is the whole state (`OVERDUE_LAST_WRITTEN_FILE`); a list that clears and returns unchanged is the
 * same list and is not written again.
 *
 * EVERY DOUBT IS A WAKE, AS TODAY: a write that fails keeps the order and records nothing, so the next tick tries again and the list is never lost between the two. An order whose
 * key cannot be read is left alone. The three stuck-link orders, and every other `org-health` class, are not touched here: their text and their route are what they were.
 *
 * WHERE: AFTER `deadMansSwitch` and BEFORE `quietOrgHealth`, so a stuck org that found an overdue item is still not a quiet org to the dead man's switch (#4065's own reason).
 *
 * THE SWITCH: `A11IGN_OVERDUE_LIST_AS_DATA=off` in the tick's environment restores the order, with no write. The one-line revert in code is the call site in `main`:
 * `quietOrgHealth(settleOverdueLists(orders, ...), ...)` back to `quietOrgHealth(orders, ...)`.
 */
export const OVERDUE_LIST_SWITCH_ENV = "A11IGN_OVERDUE_LIST_AS_DATA";

/** Where the last key written is kept, beside the other state entries. */
export const OVERDUE_LAST_WRITTEN_FILE = "org-health-overdue-written.json";

/** How many of the list's members one comment names; the key of a long list is the whole set and a comment is read by a person. */
const OVERDUE_MEMBERS_SHOWN = 60;

/**
 * @param order a tick order, of any class
 * @returns the key of an `org-health` order of class `overdue`, or `null` for any other order
 */
const overdueKeyOf = (order: any): string | null => {
  if (order?.cause !== "org-health") return null;
  const id = orgHealthClassAndKey(String(order.causeKey ?? ""));
  return id !== null && id.class === "overdue" ? id.key : null;
};

/**
 * A list unchanged since its last write is not written again, because a line written every tick would be offered by `repeatingLinesTick` as a fault of its own.
 * The comment is written before the key is kept, because a key kept for a comment that did not land would swallow the list.
 *
 * @param orders the tick's orders, as `quietOrgHealth` would be given them
 * @param seams the state directory, the environment, the log, the clock and the port the list write is made through
 * @param seams.portFor the ticket port of one tracker, by `owner/name`: the only way this function reaches a tracker
 * @param seams.dir the state directory the last key written is kept in
 * @param seams.env the environment the switch is read from
 * @param seams.log where the list's change, or a write that failed, is said
 * @param seams.now the clock the write's run id and timestamp are stamped with
 * @param seams.scope the tracker scope the port and the record are asked for
 * @returns the orders to deliver: every one that is not an `overdue` list, and an `overdue` one only when its list could not be written
 */
export function settleOverdueLists(orders: any[], { portFor, dir: directory = REVIEWER_STATE_DIR, env: environment = process.env, log = (line) => process.stderr.write(line), now = Date.now(), scope = repositoryNow() }: OverdueSettleOptions): any[] {
  if (environment[OVERDUE_LIST_SWITCH_ENV] === "off") return orders;
  const lists = orders.filter((order) => overdueKeyOf(order) !== null);
  if (lists.length === 0) return orders;
  const kept = writeChangedLists({ lists, path: join(directory, OVERDUE_LAST_WRITTEN_FILE), portFor, scope, now, log });
  return orders.filter((order) => overdueKeyOf(order) === null || kept.has(order));
}

function writeChangedLists({ lists, path, portFor, scope, now, log }: WriteChangedListsInput): Set<any> {
  const kept = new Set<any>();
  let last: unknown = readJsonObject(path).key;
  for (const order of lists) {
    const key = overdueKeyOf(order) as string;
    if (key !== last) last = writeOverdueListOrKeep({ order, key, last, kept, path, portFor, scope, now, log });
  }
  return kept;
}

function writeOverdueListOrKeep({ order, key, last, kept, path, portFor, scope, now, log }: OverdueListWriteOrKeep): unknown {
  try {
    writeOverdueList({ order, key, path, portFor, scope, now, log });
    return key;
  } catch (error) {
    return keepRefusedOverdueOrder({ order, err: error, kept, last, log });
  }
}

function keepRefusedOverdueOrder({ order, err, kept, last, log }: RefusedOverdueOrder): unknown {
  kept.add(order);
  log(`org-health: COULD NOT WRITE the overdue list to #${STANDING_ROW} (${String((err as any)?.message ?? err).split("\n", 1)[0].slice(0, 120)}) -- the order stands this tick.\n`);
  return last;
}

function writeOverdueList({ order, key, path, portFor, scope, now, log }: OverdueListWrite): void {
  const members = key.split(",").filter((member) => member !== "");
  const shown = members.slice(0, OVERDUE_MEMBERS_SHOWN).join(", ") + (members.length > OVERDUE_MEMBERS_SHOWN ? `, and ${members.length - OVERDUE_MEMBERS_SHOWN} more` : "");
  const detail = String(order.prompt ?? "").split("\n", 1)[0].replace(/^ORG HEALTH: `overdue` HAS TRIPPED\. /, "");
  portFor(scope).postDecision({ tracker: TRACKER, scope, id: Number(STANDING_ROW) }, { role: "work-gate", runId: `tick-${now}`, kind: "overdue-list", text:
    `**work-gate, org-health \`overdue\`:** the list changed at ${new Date(now).toISOString()}. It is recorded here and woke nobody (agent-org#491); the stuck-link numbers still do.\n\n`
    + `${detail}\n\nAll ${members.length}: ${shown}` });
  writeJsonObject(path, { key });
  log(`org-health: overdue list changed (${members.length} item(s)) -- written to #${STANDING_ROW}, no order.\n`);
}
