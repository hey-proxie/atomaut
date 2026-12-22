/**
 * Split out of `src/work-gate/tick/tick-decisions-and-flags.ts` so every part stays within 500 lines (max-lines burndown, module 18 declarations).,Moved: ClearedOutcome, ClearedSeams, armOne, armedReadingOf, armingPortOf, blockerClearedOrderOf, blockerClearedPrompt, blockerClearedReading, clearedOutcomeFor, everyFamilyOff, exitPartial, readHostDrift, readLanes, recheckFlagOn, refusedListings, rowsOffBoardOrSay, staleRefusalOf, tickReadingLines. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { spawnSync } from "node:child_process";
import { CLAIM_LABEL } from "../../claim-labels.ts";
import { todayIso, ANSWER_PREFIX } from "../../waiting-condition.ts";
import { subjectMention, subjectRef } from "../../review-attribution.ts";
import { machineryFlagOn, type CanaryState } from "../../org-health/fleet-build-readings.ts";
import { RECHECK_FLAG } from "../shared-file-orders.ts";
import type { ChangeRef } from "../../ticket-port/port.ts";
import { githubTicketAdapter, TRACKER } from "../../ticket-port/github-adapter.ts";
import { armedAlready, EXIT as ARM_EXIT, runArmPr } from "../../arm-pr.ts";
import { shouldBeMerging } from "../causes/pr-checks.ts";
import { readEjections, readReenqueueState } from "../causes/pr-ejected.ts";
import { patchUnchangedSince, refusalCommitOf } from "../causes/pr-reviews.ts";
import { REVIEW_STATE, reviewStateOf } from "../pr-state.ts";
import {
  EXIT, conditionalFor, defaultRun, isGhRun, readPrs, standingFor,
} from "../reads/read-memo-and-exit.ts";
import { readArming, readOpenRows, readPromotableRows, readReadyRows } from "../reads.ts";
import { type Budget, budgetLine } from "../../gh-conditional.ts";
import {
  type BlockerClearedDrop, clearingAskWindow, holderWaitingOn, staleClearing,
} from "../causes/rows-blocker-cleared.ts";
import { readChairmanBlocked } from "../causes/rows-chairman.ts";
import { readRowsOffBoard } from "../causes/rows-off-board.ts";
import { rowsWithOpenPr } from "../../work-gate.ts";
import {
  type ArmingPort, MAX_ROW_ORDERS_PER_TICK, REVIEWER_STATE_DIR, type Scope, type ScopeRepository,
  aimOf, declaredBlockers, labelsOf, sessionOf, tagged,
} from "../vocabulary.ts";
import { commandProgram } from "../../command-program.ts";

/**
 * THE GATE COULD SEE A ROW BECOME RUNNABLE AND HAD NOBODY TO TELL -- #2027.
 *
 * MEASURED 2026-09-22. PR #1957 merged at 21:26:01Z and closed #1948 one second later, leaving #1908 --
 * `in-progress`, `session:worker-capture` -- with every blocker closed and six rows queued behind it. The
 * `work:gate` run 31 minutes later emitted NO CAUSE FOR `worker-capture` AT ALL. `ready-row-unclaimed`
 * skips it (claimed, and not `ready`), and every other cause addresses a session that does NOT hold the
 * row: the whole causal vocabulary was written for the unclaimed pool.
 *
 * `prompt:session` IS NOT THE FALLBACK. It refused with `NOT PROMPTED: "worker-capture" is working`, and
 * at the time a refused prompt was dropped rather than queued. What actually delivered the news was
 * `answer:worker-capture` applied to #1908 BY HAND -- a label meaning "someone owes you an answer"
 * pressed into service as "your work is unblocked", two meanings in one namespace, which is the exact
 * collision `row-file.ts`'s own header records for `session:`.
 *
 * ONCE PER ROW PER CLEARING, AND THE KEY IS THE SET THAT CLEARED. `fleetBatchOrders` learned this from
 * #1799: a key that names the state re-fires when the state moves and stays quiet while it does not. So
 * the closed blockers' numbers are IN the key -- the same row blocked again on a new row and cleared
 * again is a NEW question and reaches its holder, while an unchanged clearing is one order, not one every
 * tick.
 *
 * A ROW WITH NO BLOCKER AT ALL IS NOT A CLEARING. `blockedBy.nodes` empty means nothing ever blocked it,
 * and every claimed row in the tracker would otherwise be announced as freshly unblocked on the first
 * tick after this shipped -- a cause that fires on every member of its population the day it lands is
 * noise, and noise is how a real signal gets filtered out.
 *
 * AND NEITHER IS A ROW STILL WAITING ON SOMETHING ELSE. `waitingOn` is asked in full, so a row whose
 * `blockedBy` cleared while its `Not-before:` is still in the future, or which owes an answer, is not
 * announced as runnable. The rule this file already applies to the offer path applies here: a declared
 * wait shelves the row, and the LAST of a row's conditions to clear is the one that frees it.
 *
 * AND NOT A ROW THE FLEET HOLDS (#2186). This asks `fleetWaitingOn`, not `waitingOn`, because the split
 * between them was drawn for the OFFER path -- whether a row is reachable by the engineer pool -- and this
 * cause is not that: it addresses the session that already holds the row and says "PICK IT BACK UP". For
 * that caller a live `Fleet-hold-until:` is as disqualifying as an open `blockedBy` edge. Measured
 * 2026-09-23: #2114's holder was woken at 15:37Z for a row the fleet held until 22:00Z, while the same
 * tick's shelf line said so. The hold clears itself, so the order goes out the tick after it passes.
 *
 * AND NOT A HOLDER WHO HAS ALREADY RESUMED (#2161). An open pull request whose `Closes:` names the row is
 * the holder's own answer to this cause: they picked the row back up, built it and opened the PR, and
 * "PICK IT BACK UP" is then a question with a known answer. Measured 2026-09-23 on three rows: 6m56s past a
 * green draft (#2031), 1m47s (#2145), and 2m24s after APPROVED and in the merge queue (#2170) -- and
 * because this is an ACTION cause `wake`'s twenty-minute expiry re-offers it for as long as the key still
 * matches, so the bound is `MAX_DELIVERIES` and reaching it labels a built, green row `needs:chairman`.
 * THE PR IS THE DISCRIMINATOR, on `worker-judge`'s argument on the row: an open PR means ACTED ON. `prs` is the read
 * `draftOrder` already made, so the narrowing spends no call and does not touch `GH_READS`. #3451 OVERTURNED THE SECOND HALF of that
 * argument, "a claim timestamp is not one": a claim is REFUSED while a `blockedBy` edge is open, so a holder that claimed after
 * the last blocker closed was told by the claim itself, and "abandoned after claiming" is `claim-stalled`'s to find, not this
 * cause's (#3390: claimed 101 s after the clearing, woken 91 minutes later, 1 min 46 s after its PR opened). `claimFacts` carries
 * what the claim-stall tick already read, and a drop is returned with its reason beside the orders -- see `staleClearing`.
 *
 * #2741: A CLEARING THAT DOES NOT RECUR BACKS OFF THE SAME WAY `unclaimedBlockerClearedOrders` DOES.
 * `closings` says when each blocker closed, and the causeKey then carries `promotionAskWindow`'s suffix
 * exactly as that function's does -- one ask at once, again at 6h and 24h, then every 72h for ever. A
 * `Not-before:`/`answer:`/`blockedBy` cycle that changes nothing about the row does not reopen the first
 * window: #1756 escalated twice in one day because the pre-#2741 key never changed and this is an ACTION
 * cause, so answering `answer:ceo` correctly reset the counter and the twenty-minute expiry rebuilt the
 * same six deliveries from zero. WITHOUT `closings` (`null`, or an old caller) every ask is the unstaged
 * first one, which is the behaviour before this backoff existed and what a refused read must fall back to.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * no other cause addresses a session that already holds a row. On 2026-09-22 #1908's last blocker closed at 21:26:02Z, the next tick said
 * nothing to `worker-capture`, and six rows sat behind it until a label meant for something else was applied by hand.
 *
 * @param rows every open row
 * @param [today] the ISO date the declared-field waits are read against
 * @param [nowMs] the clock a timestamped hold is read against, injected so a test moves time
 * @param seams the reads this cause takes BEYOND `rows` itself, bundled so a 5th positional parameter does not join `nowMs` (`max-params`)
 * @param [seams.openPrs] `readPrs`'s open pull requests. OMITTED MEANS "NOT ASKED", and the cause then behaves exactly as before #2161: it fails toward telling the holder, never toward silence
 * @param [seams.closings] `readRecentlyClosed`'s map, or `null` for "not asked or refused" -- see this function's own header for what that falls back to
 * @param [seams.claimFacts] (#3451) the claim-stall tick's reading of every claimed row (`onFacts`). OMITTED MEANS NOT ASKED (no drop, no line); `null` is a tick that read no claim, which keeps every order and says so
 * @returns `drops` are the orders NOT emitted and why; `log` is every line the tick prints about them
 */
export function blockerClearedReading(rows: any[], today: string = todayIso(), nowMs: number = Date.now(), { openPrs = [], closings = null, claimFacts }: { openPrs?: any[]; closings?: Map<number, number> | null; claimFacts?: import("../claim-stall-tick.ts").ClaimFactsOfTick | null; } = {}): {
    orders: { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[];
    drops: BlockerClearedDrop[]; log: string[];
} {
  const reading: ReturnType<typeof blockerClearedReading> = { orders: [], drops: [], log: [] };
  const resumed = rowsWithOpenPr(openPrs);
  for (const row of rows ?? []) {
    const outcome = clearedOutcomeFor(row, { resumed, today, nowMs, closings, claimFacts });
    if (outcome === null) continue;
    reading.log.push(...outcome.log);
    if (outcome.drop !== null) {
      reading.drops.push(outcome.drop);
      continue;
    }
    reading.orders.push(outcome.order!);
    if (reading.orders.length >= MAX_ROW_ORDERS_PER_TICK) break;
  }
  return reading;
}

/** The per-row readings `blockerClearedReading` hands to `clearedOutcomeFor`. */
type ClearedSeams = {
  resumed: (row: any) => boolean;
  today: string;
  nowMs: number;
  closings: Map<number, number> | null;
  claimFacts?: import("../claim-stall-tick.ts").ClaimFactsOfTick | null;
};

/** What ONE row gives `blockerClearedReading`: the lines to print, the drop when the clearing is stale, the order when it is not. */
type ClearedOutcome = {
  log: string[];
  drop: BlockerClearedDrop | null;
  order: ReturnType<typeof blockerClearedReading>["orders"][number] | null;
};

/**
 * What ONE row gives `blockerClearedReading`, or `null` when the row is not a claim holder this cause may
 * order on: no session, no claim label, no declared blockers, resumed by an open pull request, still
 * waiting on something else, or between ask windows.
 *
 * THE LINE THAT MAKES `cleared` MEAN CLEARED is `holderWaitingOn`: `waitingOn` reports an OPEN `blockedBy`
 * node before anything else, so passing it is what proves every declared number above is closed -- and it
 * covers the other conditions in the same breath, which is why `declaredBlockers` does not re-ask.
 *
 * @param row the open row
 * @param seams the row's claim-holder readings: `resumed` from `rowsWithOpenPr`, the declared waits' `today` and `nowMs`, the clearing windows' `closings`, and the claim-stall tick's `claimFacts`
 * @returns the lines, the drop and the order for the row, or `null` when the row is skipped
 */
function clearedOutcomeFor(row: any, seams: ClearedSeams): ClearedOutcome | null {
  const session = sessionOf(row);
  const cleared = declaredBlockers(row);
  if (!session || !labelsOf(row).includes(CLAIM_LABEL) || cleared === null) return null;
  if (seams.resumed(row)) return null;
  if (holderWaitingOn(row, seams.today, seams.nowMs)) return null;
  const window = clearingAskWindow(cleared, seams.nowMs, seams.closings);
  if (!window) return null;
  const causeKey = `${session}/blocker-cleared/row-${subjectRef(row.repoKey, row.number)}/${cleared.join(".")}${window.suffix}`;
  const verdict = staleClearing({ row, cleared, causeKey, closings: seams.closings, claimFacts: seams.claimFacts, nowMs: seams.nowMs });
  return verdict.drop === null ? { log: verdict.log, drop: null, order: blockerClearedOrderOf({ row, session, cleared, causeKey }) } : { log: verdict.log, drop: verdict.drop, order: null };
}

/**
 * The `blocker-cleared` order for one row whose clearing passed every check: the holder is told the row is
 * theirs again, and what to say in a FIELD if it is still not runnable.
 *
 * @param seams the row and its cleared reading
 * @param seams.row the open row
 * @param seams.session the row's session, from `sessionOf`
 * @param seams.cleared the numbers of the blockers that closed
 * @param seams.causeKey the dedup key `wake`'s ledger sees
 * @returns the order
 */
function blockerClearedOrderOf({ row, session, cleared, causeKey }: { row: any; session: string; cleared: number[]; causeKey: string; }): ReturnType<typeof blockerClearedReading>["orders"][number] {
  return {
    session,
    cause: "blocker-cleared",
    subject: `row-${subjectRef(row.repoKey, row.number)}`,
    discriminator: cleared.join("."),
    prompt: blockerClearedPrompt(row, cleared),
    causeKey,
  };
}

/**
 * The `blocker-cleared` order's prompt: the row is the holder's again and is no longer blocked, and what
 * to say if it is still not runnable.
 *
 * @param row the open row
 * @param cleared the numbers of the blockers that closed
 * @returns the prompt
 */
function blockerClearedPrompt(row: any, cleared: number[]): string {
  return `${subjectMention(row)} IS YOURS AND IS NO LONGER BLOCKED. Every row it declared a dependency on `
    + `is now closed: ${cleared.map((n) => `#${n}`).join(", ")}.\n`
    + "PICK IT BACK UP; you already hold the claim, so nothing else will offer it.\n"
    + "IF IT IS STILL NOT RUNNABLE, say so in a FIELD, not a comment: "
    + `\`gh issue edit ${row.number} --add-blocked-by <n>\`, a \`Not-before: YYYY-MM-DD\` line, or `
    + `\`${ANSWER_PREFIX}<session>\` if you wait on a decision. Each clears itself.`;
}

export function readHostDrift(): { unit: string; problem: string; detail: string; }[] | null {
  const run = spawnSync(process.execPath, [commandProgram("host:check"), "--json"], { encoding: "utf8" });
  if (run.status !== 0 || typeof run.stdout !== "string") return null;
  try {
    const parsed = JSON.parse(run.stdout);
    return parsed?.asked === true && Array.isArray(parsed.findings) ? parsed.findings : null;
  } catch {
    // UNPARSEABLE IS NOT CLEAN. A future `host:check` that prints a warning before its JSON lands here,
    // and the only safe reading of output this function does not understand is that it did not ask.
    return null;
  }
}

/**
 * `readRowsOffBoard`, saying on stderr when it could not ask (split out of `main`, which sits on `complexity`'s limit).
 * A refused read emits no order and MUST NOT read as a clean board, so the difference is written where the tick log reads.
 *  @param [log] where a refused read is said, stderr by default
 *  @param [pools] where the read leaves the GraphQL pool it saw (#3448)
 *  @param [run] the `gh` call, the real one unless a test hands it another
 */
export function rowsOffBoardOrSay(log: (line: string) => void = (line) => process.stderr.write(line), pools: import("../../org-health/claim-and-tick-readings.ts").PoolReading[] = [],
  run: typeof defaultRun = defaultRun) {
  const facts = readRowsOffBoard(run, pools);
  if (facts === null) {
    log("CANNOT ASK which open rows are off Project 1: the read was refused. row-off-board was NOT evaluated "
      + "this tick, and that silence is not a clean board.\n");
  }
  return facts;
}

/** The two lines the tick leaves for the live hour (#5169): the GraphQL spend by cause, and how many of the REST reads came back `304`. */
export function tickReadingLines(budget: Budget, rest: { asked: number; notModified: number; }): string[] {
  return [budgetLine(budget.summary()), `gate-rest: ${rest.notModified} of ${rest.asked} conditional reads answered 304`];
}

/**
 * THE ENUMERATION: what one scope's two lanes answered. `readPrs` and `readOpenRows` (and the Ready, backlog and chairman
 * reads beside them) were the reads that assumed one repository; here each is asked of the scope's own, through `run`, which
 * is handed the repository as a second argument. EACH LANE IS `null` WHEN ITS READ WAS REFUSED and `[]` when the scope has no
 * such repository, so "could not ask" and "nothing there" never share a value (#1286), and a refusal in one scope
 * is visible beside another scope's answer instead of taking it down.
 */
export function readLanes(scope: Scope, run: (args: string[], repo?: string) => string = defaultRun) {
  const codeRepo = aimOf(scope, scope.code);
  const trackerRepo = aimOf(scope, scope.tracker);
  const aimed = (repo: string | undefined): (args: string[]) => string => standingFor(run, (args: string[]) => run(args, repo));
  // #5169: a `run` that is not the gate's own stands for `gh` (a test's), and is never given a REST read it did not make.
  const conditional = (repo: string | undefined) => (isGhRun(run) ? conditionalFor(repo) : null);
  const lane = (part: ScopeRepository | null, read: (run: (args: string[]) => string) => any[] | null) => (part === null ? [] : tagged(read(aimed(aimOf(scope, part))), scope.key, aimOf(scope, part)));
  return {
    prs: lane(scope.code, (aim) => readPrs(aim, conditional(codeRepo))),
    readyRows: lane(scope.tracker, (aim) => readReadyRows(aim)),
    promotableRows: lane(scope.tracker, (aim) => readPromotableRows(aim)),
    chairmanBlocked: lane(scope.tracker, (aim) => readChairmanBlocked(aim)),
    openRows: lane(scope.tracker, (aim) => readOpenRows(aim, conditional(trackerRepo))),
    codeRepo, trackerRepo,
  };
}

/**
 * The lane listings `scopeTick` could not read, named for the refusal report: the pull-request list of the
 * scope's code repository and the Ready rows of its tracker repository, each only when that read was
 * refused (`null`).
 *
 * @param lanes the scope's lanes as read
 * @param lanes.prs the scope's open pull requests, or `null` for a refused read
 * @param lanes.readyRows the scope's Ready rows, or `null` for a refused read
 * @param lanes.scope the scope whose repositories are named
 * @returns one line per refused listing
 */
export function refusedListings({ prs, readyRows, scope }: { prs: any[] | null; readyRows: any[] | null; scope: Scope; }): string[] {
  return [
    ...(prs === null ? [`the pull-request list of ${scope.code?.repo}`] : []),
    ...(readyRows === null ? [`the Ready rows of ${scope.tracker?.repo}`] : []),
  ];
}

/**
 * The agent host's drift, or `null` when the read could not be made -- #2174.
 *
 * SPAWNED, NOT IMPORTED, AND THE CHOICE IS MEASURED RATHER THAN STYLISTIC. The row offered three routes:
 * import `hostUnitDrift`, split it into a leaf module, or spawn `host:check`. A direct import is free at
 * LOAD -- `host-units.ts` adds one file to a closure of 21, and 39.3ms against the gate's own 39.4ms,
 * five runs each -- so the row's constraint 1, which feared the import WEIGHT, is satisfied by it and
 * would have ended the question.
 *
 * WHAT THE WEIGHT MEASUREMENT MISSES IS THE CAPABILITY CLOSURE, and that is what decided this.
 * `host-units.ts` calls `git log --all` (`addedOnSomeRef`), so importing it here puts a `history`
 * requirement into `work-gate.ts` -- and this file is reached by `row-claim/runner-rule.ts`, which most
 * of the packaging suite imports. MEASURED with `deriveClosureRequirements` over
 * `packages/lab/src/packaging/*.test.ts`, at `518de0e32` and again with the import added: **4 files
 * derive a `history` requirement, and 28 do with it.** Twenty-four test files that will never call this
 * code would owe a `History: full` declaration, paid by whoever next opens a PR whose Acceptance happens
 * to name one of them. A process boundary costs one node startup per tick and leaves the closure at 4.
 *
 * AND IT BUYS A PROPERTY THE IMPORT CANNOT. The session this cause wakes is told to run
 * `pnpm run host:check`; this spawns THE SAME FILE IN THE SAME TREE, so the gate and the human can never
 * disagree about what drifted. Two readers of one question is the defect this repository keeps
 * re-finding one level up, and here there is exactly one.
 *
 * `null` FOR EVERY UNREADABLE CASE AND NEVER `[]`, which is `readPrs`'s rule for its reason: a spawn
 * that failed, a non-zero exit, unparseable output and `asked: false` are all "not asked", while `[]` is
 * a host that was looked at and is correct. Both produce silence here and they are NOT the same claim --
 * `hostDriftOrders` keeps them apart, and `driftReport` keeps them apart for the CLI's reader.
 */
/**
 * agent-org#1187: `RECHECK_FLAG` (`holds.recheck`), READ WHERE THE ORDERS ARE DECIDED. It is a machinery flag, so its switch is `machinery:flag`, which writes the canary state and not a
 * declaration, and `perPullRequestOrders` passed nothing to `sharedFileOrders`: the re-check shipped OFF with nothing able to turn it on (#1165). Read HERE, in `decide`, because the
 * primary tick and every other scope's tick (`scopeTick`) both end in `decide`, so one read covers both and neither call site can be the one that forgot.
 * @param [asked] the reading a caller already has; a test or a replay passes it so the answer does not move with the host's state directory
 * @param [asked.asked] the flag's reading itself, when the caller already has one
 * @param [read] the flag's state; absent, unreadable or malformed is OFF (`readReenqueueState`). Its line about an unreadable file names `queue.reenqueueEjected`, which the
 *   gate's own read of the same file already said once this tick, so it is dropped here rather than repeated per scope under another flag's name.
 */
export function recheckFlagOn({ asked }: { asked?: boolean; } = {}, read: () => CanaryState = () => readReenqueueState(REVIEWER_STATE_DIR, () => undefined)): boolean {
  return asked ?? machineryFlagOn(read(), RECHECK_FLAG);
}

/**
 * SAY WHICH LANES WENT UNREAD AND END THE TICK `PARTIAL` -- the orders already printed stay real, and none is dropped.
 *
 * `refused` and `paced` are the split `tickLanes` holds (agent-org#1414). A tick whose every unread lane was SKIPPED BY DESIGN (`paced`) says so and exits `PACED`,
 * because "could not read" about a lane nobody asked is a fault that never clears; one refused lane keeps the `PARTIAL` wording and code, whatever else was paced.
 */
export function exitPartial({ refused, paced }: { refused: string[]; paced: string[]; }, delivered: number): never {
  const unread = [...refused, ...paced];
  const lanes = `${unread.length === 1 ? "that lane was" : "those lanes were"} NOT examined and may hold work.`;
  if (refused.length === 0) {
    process.stderr.write(`PARTIAL: ${paced.length} lane(s) skipped by pacing, none refused: ${paced.join(" and ")}. The ${delivered} order(s) above are real; ${lanes}\n`);
    process.exit(EXIT.PACED);
  }
  process.stderr.write(`PARTIAL: could not read ${unread.join(" and ")}. The ${delivered} order(s) above are real; ${lanes}\n`);
  process.exit(EXIT.PARTIAL);
}

/**
 * The arming port of the repository `scope` names. `armMerge` runs `arm-pr`'s own command (`runArmPr`, which is what the order has always told a manager to run:
 * the hold, authorship, ejection and blocker checks and the session label are all its) with the gate's `defaultRun`, so the identity and the call census are the
 * gate's. `runArmPr` reports an exit code, and an exit code is not "armed" (#1022), so a zero is READ BACK from the pull request's own state. Anything but a zero throws
 * with the command's own last line. `postDecision` is the ticket adapter's: a pull request is an item of the tracker whose comment endpoint is the issue's.
 */
export const armingPortOf = (scope: string): ArmingPort => {
  const tickets = githubTicketAdapter({ run: defaultRun, scope });
  return {
    postDecision: (ref, decision) => tickets.postDecision(ref, decision),
    armMerge(ref: ChangeRef) {
      const [repo, number] = ref.id.split("#");
      const said: string[] = [];
      const code = runArmPr({ argv: [`--pr=${number}`, `--repo=${repo}`], env: {}, run: defaultRun, sleep: () => "ok", log: (line) => said.push(line), error: (line) => said.push(line) });
      if (code !== ARM_EXIT.DONE) throw new Error(`arm-pr exited ${code}: ${said.filter((line) => line.trim() !== "").at(-1) ?? "it said nothing"}`);
      return armedAlready({ number, repo, run: defaultRun, error: () => {} }) !== null;
    },
  };
};

/**
 * The candidates, the arming read and the ejection split of one tick, or `null` when either read was
 * refused. The candidates are what `shouldBeMerging` says could merge, the read is `readArming`'s answer
 * for them, and the split is `readEjections`'s answer for the unarmed ones.
 *
 * @param openPrs the scope's open pull requests
 * @param required the checks that can block a merge, or null for "could not be read"
 * @param run the gate's runner
 * @returns the three readings, or `null` for a refused read
 */
export function armedReadingOf(openPrs: any[], required: string[] | null, run: (args: string[]) => string): { candidates: number[]; reading: NonNullable<ReturnType<typeof readArming>>; split: NonNullable<ReturnType<typeof readEjections>>; } | null {
  const candidates = shouldBeMerging(openPrs, required);
  const reading = readArming(candidates, run);
  const split = readEjections(reading === null ? null : reading.unarmed, run);
  if (reading === null || split === null) return null;
  return { candidates, reading, split };
}

/** Arms one pull request through the port and records it; `null` when it is armed, else why it is not (said once, short). */
export function armOne(number: number, scope: string, portFor: (scope: string) => ArmingPort, now: number, log: (line: string) => void): string | null {
  const port = portFor(scope);
  try {
    // THE ARM FIRST, THE RECORD AFTER: a comment for a pull request that was not armed would say what is not so.
    if (!port.armMerge({ host: TRACKER, id: `${scope}#${number}` })) {
      log(`pr-green-unarmed: ran the arming command on #${number} and it is NOT armed -- it stays in the order.\n`);
      return "the arming command ran and the pull request is still not armed (held, blocked on an open row, or refused: its own lines say which)";
    }
  } catch (err) {
    const why = String((err as any)?.message ?? err).split("\n")[0].slice(0, 200);
    log(`pr-green-unarmed: COULD NOT ARM #${number} (${why}) -- it stays in the order.\n`);
    return why;
  }
  let recorded = "";
  try {
    port.postDecision({ tracker: TRACKER, scope, id: number }, { role: "work-gate", runId: `tick-${now}`, kind: "pr-green-unarmed", text:
      "**work-gate, pr-green-unarmed:** this pull request was green on every required check, not held and not armed, while another candidate in the queue was armed or it was the only "
      + "one unarmed, so the arming credential is working. The gate ran `arm-pr` on it and it is armed (agent-org#488). No manager was woken." });
  } catch (err) {
    recorded = `, COULD NOT RECORD IT ON THE PULL REQUEST (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)})`;
  }
  log(`pr-green-unarmed: armed #${number}${recorded} -- no order.\n`);
  return null;
}

/**
 * Whether every acceptance family is off: both switches off and no outside shadow on (agent-org#1580,
 * #1598, #1579). Then nothing is read, checked out or run, and `armable` is `unarmed`.
 *
 * @param readings the five on/off readings the gate's families were reduced to
 * @param readings.acceptanceOn the `A11IGN_PR_ACCEPTANCE_BY_GATE` reading
 * @param readings.guardsOn the `A11IGN_PR_TREE_WIDE_GUARDS_BY_GATE` reading
 * @param readings.shadowGuards the outside home's guard shadow
 * @param readings.shadowAcceptance the outside home's acceptance shadow
 * @param readings.shadowOwned the outside home's owned-paths shadow
 */
export function everyFamilyOff({ acceptanceOn, guardsOn, shadowGuards, shadowAcceptance, shadowOwned }: { acceptanceOn: boolean; guardsOn: boolean; shadowGuards: boolean; shadowAcceptance: boolean; shadowOwned: boolean; }): boolean {
  const onFamily = acceptanceOn || guardsOn;
  const onShadow = shadowGuards || shadowAcceptance || shadowOwned;
  return !onFamily && !onShadow;
}

/**
 * PURE. agent-org#489: THE COMMIT A PULL REQUEST'S REFUSAL WAS POSTED AT WHEN NO REFUSAL ON IT STANDS AT THE HEAD IT HAS NOW, or `null` when that cannot be said.
 *
 * STALE ONLY WHEN EVERY `CHANGES_REQUESTED` ON IT IS POSITIVELY OLDER, which is the row's "only blocking review". Each one that fails the test below keeps the
 * pull request in the order, as today (EVERY DOUBT IS A WAKE, as #488 and #490 did it):
 *  - a refusal at the current head is live, whoever else refused earlier;
 *  - a refusal whose commit the payload does not name is not a comparison anybody made;
 *  - a refusal whose PATCH is the head's (#3045: a rebase, an update-branch) is the same work refused, so the rework is still owed. Only a patch KNOWN to be
 *    equal keeps it: a patch that could not be read (`patchUnchangedSince`'s `null`, a refused `withPatchIds` read) leaves the comparison to the commits, which is
 *    the row's own, and the reviewer seat is asked either way (`draftOrder` finds no verdict at a head it has not been written at).
 * `reviewStateOf` must say REFUSED too: GitHub's `reviewDecision` is what holds the pull request, and a list of reviews alone is not a decision.
 */
export function staleRefusalOf(pr: any): string | null {
  if (reviewStateOf(pr).code !== REVIEW_STATE.REFUSED) return null;
  const head = String(pr?.headRefOid ?? "");
  if (head === "" || !Array.isArray(pr?.reviews)) return null;
  const refusals = pr.reviews.filter((r: any) => r?.state === "CHANGES_REQUESTED").map((r: any) => String(r?.commit?.oid ?? ""));
  const hasNoLiveRefusal = refusals.length === 0 || refusals.some((oid: string) => oid === "" || oid === head || patchUnchangedSince(pr, oid) === true);
  if (hasNoLiveRefusal) return null;
  return refusalCommitOf(pr);
}
