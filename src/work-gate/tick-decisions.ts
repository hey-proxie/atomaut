/**
 * Split out of `src/work-gate/tick.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: OVERDUE_LIST_SWITCH_ENV, REPEATING_LINE_SWITCH_ENV, claimStallsWithFacts, closedRowsOf, otherTrackerClaims, redPrFacts, writeCount. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { CLAIM_LABEL } from "../claim-labels.ts";
import { subjectRef } from "../review-attribution.ts";
import { type RepeatingGroup } from "../repeating-lines.ts";
import { redSinceOf } from "../org-health/overdue-readings.ts";
import { isBrokenRed } from "../red-pr.ts";
import { holdersOf } from "../pr-hold-state.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import type { TicketPort } from "../ticket-port/port.ts";
import { ownerOfPr } from "./pr-orders/pr-gate-readings.ts";
import { claimStallsNow } from "./claim-stall-tick.ts";
import { defaultRun, repoNow } from "./reads/read-memo-and-exit.ts";
import { readClaimedRowComments, readElsewherePrs } from "./reads.ts";
import { type KeyedClosedClaimedRow, readClosedClaimedRows } from "./causes/rows-claims-closed.ts";
import { readOtherScopes } from "../work-gate.ts";
import { labelsOf } from "./vocabulary.ts";

/**
 * `claimStallsNow`'s orders beside the facts it built them from, as the two arguments `decide` takes: the facts reach `blockerClearedOrders` and the orders reach
 * `claim-stalled`. `claimFacts` stays `undefined` when the tick never reported one, which `blockerClearedReading` reads as "not asked".
 *
 * @param rows the rows the stall pass reads
 * @param claimedComments the comments of the claimed rows
 * @param prs the open pull requests
 * @param otherScopes the other repositories' lanes, already read this tick (#3566): their open lists are not asked again
 * @param seams the seams `claimStallsNow` is given beside the facts: its `run`, its pacing and the stubs of its reads
 * @param waitFacts the wait facts this tick read, so a holder's body `Waiting-for:` is read against the same facts the ready rows are
 */
export function claimStallsWithFacts(rows: Parameters<typeof claimStallsNow>[0], claimedComments: Parameters<typeof claimStallsNow>[1], prs: Parameters<typeof claimStallsNow>[2], otherScopes: ReturnType<typeof readOtherScopes>,
  seams: Pick<NonNullable<Parameters<typeof claimStallsNow>[3]>, "tick" | "merged" | "elsewhere" | "log"> & { run?: (args: string[], repo?: string) => string; openRowsPaced?: boolean; } = {},
  // #1183: the wait facts this tick read, so a holder's body `Waiting-for:` is read against the same facts the ready rows are
  waitFacts: import("../wait-condition.ts").WaitFacts | null = null): { claimStalls: ReturnType<typeof claimStallsNow>; claimFacts: import("./claim-stall-tick.ts").ClaimFactsOfTick | null | undefined; } {
  let claimFacts: import("./claim-stall-tick.ts").ClaimFactsOfTick | null | undefined;
  const { run, openRowsPaced = false, ...stubs } = seams;
  // agent-org#747: `trackers` is every OTHER declared tracker's claimed rows, from the lanes already read, so the stall pass evaluates their holders too
  const claimStalls = claimStallsNow(rows, claimedComments, prs, { onFacts: (facts) => { claimFacts = facts; }, openRowsPaced,
    elsewhere: () => readElsewherePrs(undefined, undefined, otherScopes), trackers: () => otherTrackerClaims(otherScopes, run), waitFacts, ...stubs });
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
 */
export function redPrFacts(prs: any[], decided: { cause: string; subject: string; }[], options: { holdStands?: (pr: any) => boolean; } = {}) {
  const ordered = new Set(decided.filter((order) => order.cause === "pr-checks-failing").map((order) => order.subject));
  const asked = (pr: any) => ordered.has(`pr-${subjectRef(pr.repoKey, pr.number)}`) || holdersOf(labelsOf(pr)).length > 0;
  return prs.filter((pr) => asked(pr) && isBrokenRed(pr, options)).map((pr) => {
    const owner = ownerOfPr(pr);
    const login = pr.author?.login;
    return { number: pr.number, owner: owner.source === "ceo" ? null : owner.session,
      redSince: redSinceOf(pr, options),
      // The shared account opens every PR, so "its owner's comment" is a comment by the account that opened it.
      ownerCommentAts: (pr.comments ?? []).filter((c: any) => login && c?.author?.login === login).map((c: any) => Date.parse(c?.createdAt)).filter(Number.isFinite) };
  });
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
export function closedRowsOf({ key, numbers, many, run, log }: { key: string; numbers: number[]; many: boolean; run: (args: string[], repo?: string) => string; log: (line: string) => void; }): KeyedClosedClaimedRow[] | null {
  const tracker = key === "" ? undefined : homeProjectDeclaration().tracker.find((t) => t.key === key);
  const read = tracker === undefined && key !== "" ? null : readClosedClaimedRows(numbers, run, tracker, log);
  if (read === null) {
    const named = key === "" ? repoNow() : tracker?.repo;
    if (many) log(`closed-claim: the closed rows of ${key === "" ? "the home tracker" : `tracker \`${key}\``} were NOT read this tick (UNREAD, which is not "no closed claim"${named === undefined ? "" : `; the cause is the \`closed-claim: the read of ${named}\` line`}).\n`);
    return null;
  }
  return read;
}

/**
 * agent-org#492 (Phase 1 of a11ign/a11ign#4505): A REPEATING LOG LINE THAT AN OPEN ROW ALREADY CITES DOES NOT WAKE `orchestrator` AGAIN.
 *
 * The detector (`repeating-lines.ts`) offers a line to `orchestrator` to fix, file `ready` or allowlist; once it is FILED, the same line kept waking
 * the seat each time its key window expired, with nothing left to decide. MEASURED 2026-10-10 on the trace store's `repeating-log-line` wakes of the 7
 * days before (the delivered order's first quoted line, normalised as below, against the bodies of the rows open at the wake): 10 of the 56 wakes whose
 * order could be read named a line a row open at that moment cited, 4 of them in this tracker and 6 in `a11ign/agent-org`'s.
 *
 * WHAT "CITES" MEANS: the first `CITE_PREFIX_CHARS` of the line, normalised by `normaliseLine` (numbers, shas and times are one line), occurs in the
 * row's normalised title and body. The prompt cuts a line at 300 characters and a row rarely quotes it whole, so a prefix is the match; a line whose
 * normalised prefix is under `CITE_MIN_CHARS` is never matched, because a short needle cites anything and the failure to avoid is a fault nobody is told
 * about. Every doubt is a wake, as today: an unreadable row, a closed one and a body that no longer carries the line are all "not cited".
 *
 * THE ROWS IN HAND ARE THE CANDIDATES AND THE PORT IS THE ASK. `openRows` were read this tick for the other causes (bodies included), so narrowing
 * costs no call; each candidate is then re-read through the ticket port (`readItem`, level-triggered: act only if it still holds) and a cite counts only
 * when THAT answer is open and still carries the line. One read per cited line per tick, at most `CITE_VERIFY_MAX` for a line. NO ROW IS ASKED PER OPEN
 * ROW: `readOpenItems` carries no body, and `readItem` for each of about 100 rows would be a call apiece on every tick a fault lasts. THE ROWS IN HAND
 * ARE THE PRIMARY'S AND EVERY SCOPE'S THAT DECLARES A TRACKER; `a11ign/agent-org` declares none here, so its rows (6 of the 10 above) are not seen
 * and that line still wakes the seat.
 *
 * THE ROW WRITE is one `postDecision` carrying the count, at the ticks where the run is 30, 60, 120, 240 ... long (`isCountMilestone`): the count moves
 * by one a tick, so the doubling is a schedule that needs no state file, and a day-long fault is five comments and not seven hundred.
 *
 * THE SWITCH: `A11IGN_REPEATING_LINE_SUPPRESSION=off` in the tick's environment restores every order, as `A11IGN_ORG_HEALTH_SUPPRESSION=off` does for its
 * detector. The one-line revert in code is the call site in `main`: `repeatingLinesTick({ settle: ... })` back to `repeatingLinesTick()`.
 */
export const REPEATING_LINE_SWITCH_ENV = "A11IGN_REPEATING_LINE_SUPPRESSION";

export function writeCount({ group, headline, now, port, ref }: { group: RepeatingGroup; headline: string; now: number; port: TicketPort; ref: { tracker: string; scope: string; id: number; }; }): string {
  const quoted = headline.slice(0, 300).replaceAll("```", "'''");
  const text = `**work-gate, repeating-log-line:** a line this row cites has repeated ${group.atLeast ? "at least " : ""}${group.count} consecutive ticks, first seen ${group.since}:\n\n` + "```\n" + quoted + "\n```\n\n" + "Because this row is open and cites it, the gate does not wake `orchestrator` for it again (agent-org#492). This is the count at this tick; the next comment is at twice it. If the fault is fixed the line stops repeating; if this row closes first, the line is offered again.";
  try {
    port.postDecision(ref, { role: "work-gate", runId: `tick-${now}`, kind: "repeating-line-count", text });
    return ", count written to the row";
  } catch (err) {
    return `, COULD NOT WRITE THE COUNT (${String((err as any)?.message ?? err).split("\n")[0].slice(0, 120)})`;
  }
}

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
