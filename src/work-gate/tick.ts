import { join } from "node:path";
import { CLAIM_LABEL } from "../claims/claim-labels.ts";
import { todayIso } from "../holds/waiting-condition.ts";
import { subjectRef } from "../review/review-attribution.ts";
import { redSinceOf } from "../org-health/overdue-readings.ts";
import { ghQueueTick } from "../gh-ledger/queue-tick.ts";
import { isBrokenRed } from "../pulls/red-pr.ts";
import { holdersOf } from "../pulls/pr-hold-state.ts";
import { REPO } from "../project/project-identity.ts";
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { TicketPort } from "../ticket-port/port.ts";
import { githubTicketAdapter, TRACKER } from "../ticket-port/github-adapter.ts";
import { recordIgnoredChairmanLabels } from "../failures/failure-recorders.ts";
import { readJsonObject } from "../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../claims/claim-stall.ts";
import { ownerOfPr } from "./pr-orders/pr-gate-readings.ts";
import { classAndKeyOf as orgHealthClassAndKey } from "./org-health-suppression.ts";
import { TABLE_ROW as STANDING_ROW } from "../board/board-truth-audit.ts";
import { claimStallsNow, closedClaimsNow } from "./claim-stall-tick.ts";
import { familyMember, undeclaredFamilyKey } from "../pulls/arm-pr.ts";
import { defaultRun, holdTickBudget, isGateProcess, readWithFirstWaveTogether, repoNow, restReadsOfTick, runBatch } from "./reads/read-memo-and-exit.ts";
import { readClaimedRowComments, readElsewherePrs, readOpenRows, readPromotableRows } from "./reads.ts";
import { readChairmanBlocked } from "./causes/rows-chairman.ts";
import { type KeyedClosedClaimedRow, readClosedClaimedRows } from "./causes/rows-claims-closed.ts";
import { type EmergencyPriorityOption, type OfferHierarchy, emergencyHierarchyNow, readChairmanPriority, readEmergencyPriorityOption } from "./causes/rows-offer.ts";
import { readOtherScopes } from "../work-gate.ts";
import { REVIEWER_STATE_DIR, labelsOf } from "./vocabulary.ts";
import { blockerClearedReading, cutBackFirst, decide, tickReadingLines } from "./tick/tick-decisions-and-flags.ts";
import { isRestConditionalOn, tickBudget } from "../gh/gh-conditional.ts";
import { attempt } from "../lib/attempt.ts";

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
 * #3451: what `decide`'s `blocker-cleared` cause did NOT order, said on the tick's log the way `SHELVED row #n:` says a shelved row, so a row that stopped being asked is
 * findable. A second pure reading of the same arguments (no read, no write) rather than a side channel out of `decide`, which returns orders and nothing else.
 *
 * @param options what `decide` was given this tick
 * @param options.openRows the open rows
 * @param options.prs the open pull requests
 * @param options.closings the closings `decide` was given
 * @param options.claimFacts the open claims' facts, `undefined` when the tick never reported them
 */
export function reportClearingDrops({ openRows, prs, closings, claimFacts }: Parameters<typeof decide>[0]) {
  process.stderr.write(blockerClearedReading((openRows as any[]), { today: todayIso(), nowMs: Date.now(), openPrs: prs, closings, claimFacts }).log.join(""));
}

/**
 * #3535: A CLOSED ROW'S CLAIM RIDES THE SAME ORDERS as the open claims': the release (and the interrupt) is one more `claim-stalled` order. The read was made with the
 * follow-ups (`closedClaimsWhenWorkerListed`), so this costs no call; `claimFacts` is untouched, because it describes the OPEN claims the blocker-cleared reading is about.
 *
 * @param stalls the stall pass's result, which the closed claims' orders are added to
 * @param read the closed claims the tick read, with its follow-ups
 */
export function withClosedClaims(stalls: ReturnType<typeof claimStallsWithFacts>, read: ReturnType<typeof closedClaimsWhenWorkerListed>): ReturnType<typeof claimStallsWithFacts> {
  const { home: closedClaims, keyed } = splitClosedClaimsByTracker(read);
  return { ...stalls, claimStalls: [...stalls.claimStalls, ...closedClaimsNow(closedClaims, { trackerRepo: repoNow(), stateDir: REVIEWER_STATE_DIR }), ...keyedClosedClaimOrders(keyed)] };
}

/**
 * `claimStallsNow`'s orders beside the facts it built them from, as the two arguments `decide` takes: the facts reach `blockerClearedOrders` and the orders reach
 * `claim-stalled`. `claimFacts` stays `undefined` when the tick never reported one, which `blockerClearedReading` reads as "not asked".
 *
 * @param rows the rows the stall pass reads
 * @param claimedComments the comments of the claimed rows
 * @param options the open pull requests, the other repositories' lanes, the seams and the wait facts
 * @param options.prs the open pull requests
 * @param options.otherScopes the other repositories' lanes, already read this tick (#3566): their open lists are not asked again
 * @param options.seams the seams `claimStallsNow` is given beside the facts: its `run`, its pacing and the stubs of its reads
 * @param options.waitFacts the wait facts this tick read, so a holder's body `Waiting-for:` is read against the same facts the ready rows are
 */
export function claimStallsWithFacts(rows: Parameters<typeof claimStallsNow>[0], claimedComments: Parameters<typeof claimStallsNow>[1],
  { prs, otherScopes, seams = {}, waitFacts = null }: { prs: Parameters<typeof claimStallsNow>[2]["prs"]; otherScopes: ReturnType<typeof readOtherScopes>;
    seams?: Pick<NonNullable<Parameters<typeof claimStallsNow>[2]>, "tick" | "merged" | "elsewhere" | "log"> &{ run?: (args: string[], repo?: string) => string; openRowsPaced?: boolean; };
    waitFacts?: import("../holds/wait-condition.types.ts").WaitFacts | null; }): { claimStalls: ReturnType<typeof claimStallsNow>; claimFacts: import("./claim-stall-tick.ts").ClaimFactsOfTick | null | undefined; } {
  let claimFacts: import("./claim-stall-tick.ts").ClaimFactsOfTick | null | undefined;
  const { run, openRowsPaced = false, ...stubs } = seams;
  const claimStalls = claimStallsNow(rows, claimedComments, { prs, onFacts: (facts) => { claimFacts = facts; }, openRowsPaced,
    elsewhere: () => readElsewherePrs(undefined, { known: otherScopes }), trackers: () => otherTrackerClaims(otherScopes, run), waitFacts, ...stubs });
  return { claimStalls, claimFacts };
}

/**
 * agent-org#747: THE CLAIMED ROWS OF EVERY OTHER DECLARED TRACKER, which the stall pass evaluates beside the home tracker's. `rows` are the lanes' own open rows
 * (already read this tick, and `null` for a refusal, which the pass says as unread); the comments of the claimed ones are one `issue list` of THAT tracker's
 * repository, asked only for a tracker that holds a claimed row, so a quiet tracker costs nothing. A scope with no tracker of its own has no rows to claim.
 *
 * @param otherScopes the other repositories' lanes, already read this tick (#3566)
 * @param [run] the `gh` seam, handed the repository to aim at as its second argument (a test stubs it)
 */
export function otherTrackerClaims(otherScopes: ReturnType<typeof readOtherScopes>, run: (args: string[], repo?: string) => string = defaultRun): import("./claim-stall-tick.ts").TrackerClaims[] {
  return otherScopes.flatMap(({ scope, read }) => {
    if (scope.tracker === null) return [];
    const { repo } = scope.tracker;
    const claimed = read.openRows !== null && read.openRows.some((row) => labelsOf(row).includes(CLAIM_LABEL));
    return [{ key: scope.key, repo, rows: read.openRows, claimedComments: claimed ? readClaimedRowComments((args) => run(args, repo), repo) : null }];
  });
}

/**
 * agent-org#757: THE CLOSED CLAIMS OF THE HOME TRACKER, and those of each OTHER tracker by key. The home part keeps `rows: null` (an unread list, said by `closedClaimOrders`) and
 * the listing it was decided from; a keyed row is never decided as the home tracker's of the same number.
 *
 * @param read the closed claims the tick read, with the listing they were decided from
 */
function splitClosedClaimsByTracker(read: ReturnType<typeof closedClaimsWhenWorkerListed>): { home: ReturnType<typeof closedClaimsWhenWorkerListed>; keyed: Map<string, { repo: string; rows: KeyedClosedClaimedRow[]; agents: { label: string; status: string; }[] | null; }>; } {
  const keyed = new Map<string, { repo: string; rows: KeyedClosedClaimedRow[]; agents: { label: string; status: string; }[] | null; }>();
  if (read === null || read.rows === null) return { home: read, keyed };
  for (const row of read.rows) addKeyedRow(keyed, row, read.agents);
  return { home: { ...read, rows: read.rows.filter((row) => row.tracker === undefined) }, keyed };
}

function addKeyedRow(keyed: Map<string, { repo: string; rows: KeyedClosedClaimedRow[]; agents: { label: string; status: string; }[] | null; }>, row: KeyedClosedClaimedRow, agents: { label: string; status: string; }[] | null): void {
  if (row.tracker === undefined) return;
  const entry = keyed.get(row.tracker.key) ?? { repo: row.tracker.repo, rows: [], agents };
  entry.rows.push(row);
  keyed.set(row.tracker.key, entry);
}

/**
 * agent-org#757: A KEYED INSTANCE'S CLOSED ROW ENDS ITS CLAIM IN THE SAME PASS as a bare-number one's. The decision is `closedClaimsNow`'s own, asked of that tracker's repository
 * (the `ownsPr` rungs name a pull request by it) with a keyed label counted as the per-row instance it is (`familyMember`, so a `working` one is interrupted). The release carries the
 * tracker's key (agent-org#834), which is how `performRelease` reads, comments on and declines the row in THAT tracker; its subject and delivery key are spelled as the stall
 * pass spells another tracker's row (`agent-org#730`), so the two passes' orders for one row are one entry in the ledger.
 *
 * @param keyed each other tracker's closed rows and agents, by tracker key
 */
function keyedClosedClaimOrders(keyed: ReturnType<typeof splitClosedClaimsByTracker>["keyed"]): import("../claims/claim-stall.types.ts").StallOrder[] {
  return [...keyed].flatMap(([key, { repo, rows, agents }]) => closedClaimsNow({ rows, agents }, { trackerRepo: repo, stateDir: REVIEWER_STATE_DIR, isInstance: (session) => familyMember(session) !== null })
    .map((order) => {
      const row = /^row-(\d+)$/.exec(order.subject)?.[1];
      const ref = row === undefined ? null : subjectRef(key, Number(row));
      return { ...order, ...(ref === null ? {} : { subject: `row-${ref}`, causeKey: order.causeKey.replace(/\/row-(\d+)\//, `/row-${ref}/`),
        prompt: `${order.prompt}\n\nTHIS ROW IS \`${ref}\` OF \`${repo}\`, NOT THE PRIMARY'S #${row}: put \`--repo ${repo}\` on every \`gh\` command that names it, and read its number as \`${ref}\`.` }),
      ...(order.release === undefined ? {} : { release: { ...order.release, tracker: key } }) };
    }));
}

/**
 * The open pull requests whose required check has settled red AND which `pr-checks-failing` is already ordering this tick, as
 * `org-health.ts` reads them. THE ORDERS ARE CONSUMED RATHER THAN THE PREDICATE REPEATED: `failingChecksOrder` also excuses a
 * red made only of a superseded run, and a second copy of those exclusions is how a PR is called red by one cause and healthy by
 * another (`mergeCandidates`' argument). BUT THE HOLD'S EXCUSE IS THE ORDER'S AND IS ADDRESSEE-RELATIVE (#2400), so a PR a worker owns
 * and `ceo` holds is still ordered; WHETHER IT IS RED AT ALL is `red-pr.ts`'s `isBrokenRed`, asked here too (#2956), and `redSince`
 * is the EARLIEST BROKEN check's finish (`redSinceOf`), which is when its breakage began.
 *
 * #2996: `holdStands` IS WHETHER A HOLD STILL EXCUSES (`holdExcused`), so a PR whose hold has outlived its reason is red for ITS
 * OWN jobs and is read here even though `failingChecksOrder` excused it: the order excuses the addressee's own hold, which is the
 * label trusted, and a freeze that ended is the case this exists for. A PR with a hold and no order is read only when the hold lapsed.
 *
 * The shared account opens every PR, so "its owner's comment" is a comment by the account that opened it.
 *
 * @param prs the open pull requests, as the tick read them
 * @param decided the orders this tick decided
 * @param options the hold's reading
 * @param options.holdStands whether a PR's hold still excuses it
 */
export function redPrFacts(prs: any[], decided: { cause: string; subject: string; }[], options: { holdStands?: (pr: any) => boolean; } = {}) {
  const ordered = new Set(decided.filter((order) => order.cause === "pr-checks-failing").map((order) => order.subject));
  const asked = (pr: any) => ordered.has(`pr-${subjectRef(pr.repoKey, pr.number)}`) || holdersOf(labelsOf(pr)).length > 0;
  return prs.filter((pr) => asked(pr) && isBrokenRed(pr, options)).map((pr) => {
    const owner = ownerOfPr(pr);
    const login = pr.author?.login;
    return { number: pr.number, owner: owner.source === "ceo" ? null : owner.session,
      redSince: redSinceOf(pr, options),
      ownerCommentAts: (pr.comments ?? []).filter((c: any) => login && c?.author?.login === login).map((c: any) => Date.parse(c?.createdAt)).filter(Number.isFinite) };
  });
}

/**
 * (#3566, slice 5) THE TRACKER LANES `main` READS AFTER ITS OUTAGE CHECK, ASKED TOGETHER. The backlog, `needs:chairman` and open lists were three
 * synchronous `gh issue list` calls, 3.2 s summed in one gate run; through `readWithFirstWaveTogether` they cost the slowest of the three. The
 * readers, their commands and their parsing are unchanged, so only WHEN the waiting happens moves. They are asked AFTER the check that both
 * `readPrs` and `readReadyRows` were refused, not with it: folding them in would make an outage tick ask three more refused questions. What the batch
 * cannot foresee (a chairman row's events, read once the list is in hand) still runs one at a time, as before.
 *
 * @param run how a `gh` call is run
 * @param batch the batch runner, which only the default `gh` is given
 */
export function readTrackerLanes(run: (args: string[], repo?: string) => string = defaultRun, batch: typeof runBatch | undefined = run === defaultRun ? runBatch : undefined) {
  return readWithFirstWaveTogether((read) => ({
    promotableRows: readPromotableRows(read),
    chairmanBlocked: readChairmanBlocked(read),
    openRowsRead: readOpenRows(read),
  }), { run, batch });
}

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
export function closedClaimsWhenWorkerListed(agents: { label: string; status: string; }[] | null, run: (args: string[], repo?: string) => string = defaultRun,
  log: (line: string) => void = (line) => process.stderr.write(line)): { rows: KeyedClosedClaimedRow[] | null; agents: { label: string; status: string; }[] | null; } | null {
  if (agents === null) return { rows: null, agents };
  const asked = askedTrackersOf(agents, log);
  if (asked.size === 0) return null;
  return { rows: closedRowsOfEachTracker(asked, run, log), agents };
}

function closedRowsOfEachTracker(asked: Map<string, number[]>, run: (args: string[], repo?: string) => string, log: (line: string) => void): KeyedClosedClaimedRow[] | null {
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
function askedTrackersOf(agents: readonly { label: string; status: string; }[], log: (line: string) => void): Map<string, number[]> {
  const asked = new Map<string, number[]>();
  for (const { label } of agents) {
    const member = familyMember(label);
    if (member === null) sayUndeclaredFamily(label, log);
    else addAskedRow(asked, member);
  }
  return asked;
}

function addAskedRow(asked: Map<string, number[]>, member: { key: string; number: number; }): void {
  asked.set(member.key, [...(asked.get(member.key) ?? []), member.number]);
}

/**
 * The line a label that names a tracker the project does not declare is said with: its row was NOT read,
 * because nothing says whose row it holds.
 *
 * @param label the listed instance's label
 * @param log where the line is said
 */
function sayUndeclaredFamily(label: string, log: (line: string) => void): void {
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
function closedRowsOf({ key, numbers, many, run, log }: { key: string; numbers: number[]; many: boolean; run: (args: string[], repo?: string) => string; log: (line: string) => void; }): KeyedClosedClaimedRow[] | null {
  const tracker = key === "" ? undefined : homeProjectDeclaration().tracker.find((t) => t.key === key);
  const read = tracker === undefined && key !== "" ? null : readClosedClaimedRows(numbers, { run, tracker, log });
  if (read === null) {
    sayUnreadTracker({ key, tracker, many, log });
    return null;
  }
  return read;
}

function sayUnreadTracker({ key, tracker, many, log }: { key: string; tracker: { repo: string; } | undefined; many: boolean; log: (line: string) => void; }): void {
  const named = key === "" ? repoNow() : tracker?.repo;
  if (many) log(`closed-claim: the closed rows of ${key === "" ? "the home tracker" : `tracker \`${key}\``} were NOT read this tick (UNREAD, which is not "no closed claim"${named === undefined ? "" : `; the cause is the \`closed-claim: the read of ${named}\` line`}).\n`);
}

/**
 * #4524: `main`'s one call for the hierarchy -- the verified chairman rows (a read per labelled row, none when no row is) and the project's declared ranking. #4800: the claimed rows are read too.
 *
 * A label the chairman did not add is a ledger incident, written here where the tick builds `ignored`, and not in `readChairmanPriority`, which the claim reads too.
 *
 * @param rows the Ready rows
 * @param openRows every open row the gate read
 * @param options what the chairman rows and the emergency option are read with
 * @param options.run the runner the chairman rows are read through, when one is given
 * @param options.stateDir the state directory the ledger is written in
 * @param options.now the tick's time in ms
 * @param options.emergency the emergency priority option
 */
export function offerHierarchyNow(rows: any[], openRows: any[], { run, stateDir = REVIEWER_STATE_DIR, now = Date.now(), emergency = readEmergencyPriorityOption() }: { run?: (args: string[]) => string; stateDir?: string; now?: number; emergency?: EmergencyPriorityOption; } = {}): OfferHierarchy {
  const { chairmanRows, ignored } = readChairmanPriorityOfOffer(rows, openRows, run);
  return { chairmanRows, ignored: recordIgnoredChairmanLabels({ ignored, repo: REPO, stateDir, now }), milestoneRanking: homeProjectDeclaration().offerMilestones, ...emergencyHierarchyNow(rows, openRows, { emergency, run, stateDir, now }) };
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
export function readChairmanPriorityOfOffer(rows: any[], openRows: any[] = [], run?: (args: string[]) => string) {
  const readyNumbers = new Set(rows.map((row) => Number(row.number)));
  const claimedRows = openRows.filter((row) => labelsOf(row).includes(CLAIM_LABEL) && !readyNumbers.has(Number(row.number)));
  return run === undefined ? readChairmanPriority([...rows, ...claimedRows]) : readChairmanPriority([...rows, ...claimedRows], run);
}

export {
  CITE_MIN_CHARS, CITE_PREFIX_CHARS, CITE_VERIFY_MAX, REPEATING_LINE_SWITCH_ENV, citeNeedle, isCountMilestone, settleCitedRepeatingLines,
} from "./repeating-line-citations.ts";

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
export function settleOverdueLists(orders: any[], { portFor, dir = REVIEWER_STATE_DIR, env = process.env, log = (line) => process.stderr.write(line), now = Date.now(), scope = repoNow() }: {
  portFor: (scope: string) => TicketPort; dir?: string; env?: Record<string, string | undefined>; log?: (line: string) => void; now?: number; scope?: string;
}): any[] {
  if (env[OVERDUE_LIST_SWITCH_ENV] === "off") return orders;
  const lists = orders.filter((order) => overdueKeyOf(order) !== null);
  if (lists.length === 0) return orders;
  const kept = writeChangedLists({ lists, path: join(dir, OVERDUE_LAST_WRITTEN_FILE), portFor, scope, now, log });
  return orders.filter((order) => overdueKeyOf(order) === null || kept.has(order));
}

function writeChangedLists({ lists, path, portFor, scope, now, log }: { lists: any[]; path: string; portFor: (scope: string) => TicketPort; scope: string; now: number; log: (line: string) => void; }): Set<any> {
  const kept = new Set<any>();
  let last: unknown = readJsonObject(path).key;
  for (const order of lists) {
    const key = overdueKeyOf(order) as string;
    if (key !== last) last = writeOverdueListOrKeep({ order, key, last, kept, path, portFor, scope, now, log });
  }
  return kept;
}

function writeOverdueListOrKeep({ order, key, last, kept, path, portFor, scope, now, log }: { order: any; key: string; last: unknown; kept: Set<any>; path: string; portFor: (scope: string) => TicketPort; scope: string; now: number; log: (line: string) => void; }): unknown {
  try {
    writeOverdueList({ order, key, path, portFor, scope, now, log });
    return key;
  } catch (err) {
    return keepRefusedOverdueOrder({ order, err, kept, last, log });
  }
}

function keepRefusedOverdueOrder({ order, err, kept, last, log }: { order: any; err: unknown; kept: Set<any>; last: unknown; log: (line: string) => void; }): unknown {
  kept.add(order);
  log(`org-health: COULD NOT WRITE the overdue list to #${STANDING_ROW} (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)}) -- the order stands this tick.\n`);
  return last;
}

function writeOverdueList({ order, key, path, portFor, scope, now, log }: { order: any; key: string; path: string; portFor: (scope: string) => TicketPort; scope: string; now: number; log: (line: string) => void; }): void {
  const members = key.split(",").filter((member) => member !== "");
  const shown = members.slice(0, OVERDUE_MEMBERS_SHOWN).join(", ") + (members.length > OVERDUE_MEMBERS_SHOWN ? `, and ${members.length - OVERDUE_MEMBERS_SHOWN} more` : "");
  const detail = String(order.prompt ?? "").split("\n")[0].replace(/^ORG HEALTH: `overdue` HAS TRIPPED\. /, "");
  portFor(scope).postDecision({ tracker: TRACKER, scope, id: Number(STANDING_ROW) }, { role: "work-gate", runId: `tick-${now}`, kind: "overdue-list", text:
    `**work-gate, org-health \`overdue\`:** the list changed at ${new Date(now).toISOString()}. It is recorded here and woke nobody (agent-org#491); the stuck-link numbers still do.\n\n`
    + `${detail}\n\nAll ${members.length}: ${shown}` });
  writeJsonObject(path, { key });
  log(`org-health: overdue list changed (${members.length} item(s)) -- written to #${STANDING_ROW}, no order.\n`);
}

export { boardingPortOf, ROW_OFF_BOARD_SWITCH_ENV, settleOffBoardRows } from "./off-board-row-boarding.ts";

/**
 * (#4898) THE REFUSED-CALL QUEUE'S TICK, said on stderr where the tick log reads it. A write GitHub refused for a rate limit was held by `plugins/github/wrapper/gh`; the
 * gate makes it once the reset has passed and writes the 70% incident for a pool nearly spent. NEVER FAILS THE TICK: a queue that cannot be read is a line,
 * and the orders this tick would have sent are not held behind it.
 *
 * @param tick the queue's tick, which returns the lines it wrote
 * @param log where each line is said
 */
export function ghQueueTickOrSay(tick: () => string[] = ghQueueTick, log: (line: string) => void = (line) => process.stderr.write(line)) {
  const ticked = attempt(() => {
    for (const line of tick()) log(`${line}\n`);
  });
  if (!ticked.ok) log(`gh-queue: the tick could not run (${String((ticked.error as Error)?.message ?? ticked.error).split("\n")[0]}); queued calls stay queued\n`);
}
