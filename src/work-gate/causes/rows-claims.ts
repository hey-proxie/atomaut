import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { READY_LABEL, CLAIM_LABEL } from "../../claims/claim-labels.ts";
import { waitingOn, todayIso, describeWaiting } from "../../holds/waiting-condition.ts";
import { conditionHolds, declaredWaitsOf, waitItemOf } from "../../holds/wait-condition.ts";
import type { WaitFacts } from "../../holds/wait-condition.types.ts";
import { subjectIdentity, subjectMention, subjectRef } from "../../review/review-attribution.ts";
import { declaredRegionFiles } from "../../specs/region-paths.ts";
import { claimedRegionOverlapReason, claimedRegionsOf, fileOverlapReason } from "../../row-claim/file-overlap-rule.ts";
import { missingTemplateFields } from "../../row-claim/template-fields-rule.ts";
import { BLOCKED_LABEL } from "../../project/project-vocabulary.ts";
import { KEPT_CLAIMS_FILE, readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../claims/claim-stall.ts";
import { worktreeOwner } from "../../worktree/worktree-owner.ts";
import { REPO_CHECKOUT, branchesToReplace } from "../reads.ts";
import { branchIndex, branchesText } from "../cause-parts/row-branch-orders.ts";
import { MAX_ROW_ORDERS_PER_TICK, REVIEWER_STATE_DIR, type Yielding, digestOf, isChairmanRow, labelsOf, laneOwnerOf, sessionOf } from "../vocabulary.ts";

const templateGapText = (missing: string[]): string => `its body has no ${missing.map((f) => `\`## ${f}\``).join(", ")}`;

/**
 * #4524: B4's verdict for one row, and for a CHAIRMAN row the holders it walked past. The chairman's amendment of 2026-10-09 ("trumps everything else ... I don't want
 * to wait"): an overlap with a holder that is not itself a chairman row does not shelve the row; the holder rebases onto it, and the merge queue already serialises the
 * merges. TWO CHAIRMAN ROWS STILL EXCLUDE EACH OTHER -- the same file edited by two sessions at once is a conflict whichever of them is the chairman's. A holder is a
 * chairman row's own when it is a claimed chairman row, or a pull request declaring `Closes` on one.
 * @param row the row being offered
 * @param ask the open pull requests, the claimed rows and the seams to ask them with
 * @param ask.prFiles the open pull requests with their files
 * @param ask.claimed the claimed rows with their files
 * @param ask.options the Region read's seams, and the chairman rows
 */
function overlapVerdict(row: any, { prFiles, claimed, options }: { prFiles: Parameters<typeof partitionUnclaimed>[1]; claimed: { number: number; files: string[]; }[]; options: Parameters<typeof blockedOnClaimedRow>[2] & { chairmanRows?: ReadonlySet<number>; }; }): { reason: string | null; yielded: Yielding["holders"]; } {
  const refusal = (prs: typeof prFiles, rows: typeof claimed) => blockedOnOpenPr(row, prs, options) ?? blockedOnClaimedRow(row, rows, { ...options, openPrs: prs });
  const full = refusal(prFiles, claimed);
  if (full === null || !isChairmanRow(row, options.chairmanRows)) return { reason: full, yielded: [] };
  const holdsChairmanRow = (n: number) => options.chairmanRows?.has(n) === true;
  const remaining = refusal(prFiles.filter((pr) => (pr.closes ?? []).some(holdsChairmanRow)), claimed.filter((holder) => holdsChairmanRow(holder.number)));
  if (remaining !== null) return { reason: remaining, yielded: [] };
  return { reason: null, yielded: [
    ...claimed.filter((holder) => refusal([], [holder]) !== null).map((holder) => ({ kind: "row" as const, number: holder.number })),
    ...prFiles.filter((pr) => refusal([pr], []) !== null).map((pr) => ({ kind: "pr" as const, number: pr.number })),
  ] };
}

/**
 * #3475: why B4 would refuse this row RIGHT NOW because of a row somebody has ALREADY CLAIMED, or `null`. A claimed row holds its Region's
 * files from its claim, and has no open pull request until its first push, so `blockedOnOpenPr` cannot see it -- #3414 was offered and
 * claimed over three files #3423 had held for 27 minutes. The reason names the holder, and it clears when that row closes or is released:
 * the shelving is derived each tick from the `openRows` the gate already read, and writes nothing.
 *
 * FAILS THE WAY THE PULL-REQUEST HALF DOES: no `openRows` read, or a row with no Region section, is "cannot ask" and shelves nothing,
 * and the claim still asks (and refuses on a failed read). `claimed` is {@link claimedRegionsOf}'s output, computed once per call.
 * @param row the row being offered
 * @param claimed the claimed rows with their files
 * @param options the Region read's seams, and the blockers and open pull requests to ask
 * @param options.rootFiles the files of the tree the Region paths are read against
 * @param options.blockersOf how the gate answers "what blocks that row", from the `blockedBy` it holds
 * @param options.openPrs the open pull requests and the rows each closes
 */
export function blockedOnClaimedRow(row: any, claimed: { number: number; files: string[]; }[], options: { rootFiles?: Set<string>; blockersOf?: (row: number) => number[] | null; openPrs?: { closes?: number[]; }[]; }): string | null {
  if (claimed.length === 0) return null;
  const mine = declaredRegionFiles(String(row?.body ?? ""), options);
  if (mine === null) return null;
  return claimedRegionOverlapReason(mine, claimed, { rowNumber: Number(row?.number), blockersOf: options.blockersOf, openPrs: options.openPrs });
}

/**
 * Why B4 would refuse this row RIGHT NOW, or `null` when it would not -- and `null` whenever the question
 * cannot be answered from what the gate has already read.
 *
 * NO REGION IS NOT NO OVERLAP, and this must agree with `row-claim.ts` about that or the gate would
 * shelve rows the claim would grant. `declaredRegionFiles` returns `null` for a body with no Region
 * section at all; `sessionEligibilityReason` treats that as CANNOT ASK and skips B4 rather than refusing,
 * so this returns `null` too. A Region naming no path is `[]`, which `fileOverlapReason` itself answers
 * with "no overlap" -- a real comparison, and not this function's to second-guess.
 *
 * #2101: THE ROW'S OWN NUMBER GOES WITH ITS REGION. A pull request declaring `Closes #<this row>` is this
 * row's own work and cannot be a reason to withhold it -- the gate shelved #2076 behind #2077, the PR
 * that WAS #2076, and it and two rows behind the same file went nowhere for 1h41m. This must agree with
 * `row-claim.ts` about that for the same reason the Region read does: a gate that shelves what the claim
 * would grant is a gate nobody can act on.
 *
 * #2493: AND SO DOES THE HELD-PR EXCLUSION, for the same reason: a PR carrying `hold:` whose every closed row is
 * `blockedBy` this row is waiting on it and cannot merge first, so it is no reason to withhold the row -- #2399 was
 * shelved behind #2376, which was waiting on #2399. `blockersOf` is how the gate answers "what blocks that row" from
 * the `blockedBy` it already holds for every open row (`blockersFromRows`), so it makes no call of its own.
 * With no comparable open PR no refusal is possible, and reading the row's Region to find that out would spawn `git ls-tree` for an answer already known.
 * @param row the row whose Region files are overlapped with the open PRs'
 * @param prFiles the open PRs with their files
 * @param [options] the Region read's seams
 * @param options.rootFiles `rootFiles` is
 *   passed to `declaredRegionFiles` so a test can name its own tree rather than needing this repository's
 * @param options.blockersOf how the gate answers "what blocks that row", from the `blockedBy` it holds
 */
export function blockedOnOpenPr(row: any, prFiles: { number: number; files: string[]; changedFiles: number; closes?: number[]; held?: boolean; }[], options?: { rootFiles?: Set<string>; blockersOf?: (row: number) => number[] | null; }): string | null {
  if (prFiles.length === 0) return null;
  const mine = declaredRegionFiles(String(row?.body ?? ""), options);
  if (mine === null) return null;
  return fileOverlapReason(mine, prFiles, { rowNumber: Number(row?.number), blockersOf: options?.blockersOf }).reason;
}

/**
 * How many ticks in a row a refusal repeats before it is reported: about 30 minutes at the tick's 2-minute cadence.
 * It is long enough that a passing one clears first (a declined claim whose tree is on its way out, a release whose kept tree is about to be adopted), and short enough that a stuck row costs half an hour and not a working day.
 */
export const UNCLAIMABLE_AFTER_TICKS = 15;

/** The streak memory, beside `claim-stalls.json` and the wake ledger: `{ "<row>": { reason, ticks } }`. */
export const CLAIM_REFUSALS_FILE = "claim-refusals.json";

/**
 * `claimRefusalStreaksNow` over the rows `decide` will OFFER -- the same `partitionUnclaimed` reading, so the streaks advance on
 * those rows and on no others (a row shelved for B4 or a branch on `origin` is not being refused by the claim, it is not offered).
 * @param rows the rows the gate read
 * @param prFiles the open pull requests with their files
 * @param options the seams `partitionUnclaimed` reads with
 */
export function offeredRefusalStreaks(rows: Parameters<typeof partitionUnclaimed>[0], prFiles: Parameters<typeof partitionUnclaimed>[1], options: Parameters<typeof partitionUnclaimed>[2]) {
  return claimRefusalStreaksNow(partitionUnclaimed(rows, prFiles, options).offerable);
}

/**
 * THE WHOLE OF THIS CAUSE'S MEMORY FOR ONE TICK: read each offered row's refusal, advance the streaks on disk, and return them.
 * NEVER THROWS, and says so on stderr: a broken detector must not stop the orders behind it, and it returns NO streaks rather
 * than stale ones, so nothing is reported on a tick that could not be read. A refusal that only logs is read by nobody, so a stuck row is reported as an order.
 * @param offerable the rows `partitionUnclaimed` judged offerable this tick
 * @param [host] every one a seam: the state and worktrees directories, the log, the existence check and the worktree's owner
 * @param host.stateDir the state directory the streaks file lives in
 * @param host.worktreesDir the worktrees directory the target trees are under
 * @param host.log the log, stderr by default
 * @param host.exists the existence check, `existsSync` by default
 * @param host.owner the worktree's owner reader
 */
export function claimRefusalStreaksNow(offerable: any[], { stateDir = REVIEWER_STATE_DIR, worktreesDir = dirname(REPO_CHECKOUT),
  log = (line) => process.stderr.write(line), ...seams }: {
        stateDir?: string; worktreesDir?: string; log?: (line: string) => void; exists?: (path: string) => boolean;
        owner?: typeof worktreeOwner;
    } = {}): Record<string, { reason: string; ticks: number; }> {
  try {
    return streaksAfterTick({ offerable, stateDir, worktreesDir, seams });
  } catch (err: any) {
    log(`claim-refusals: could not run (${String(err?.message ?? err).split("\n")[0]}) -- no ready-row-unclaimable order this tick.\n`);
    return {};
  }
}

function streaksAfterTick({ offerable, stateDir, worktreesDir, seams }: {
  offerable: ReadyRow[]; stateDir: string; worktreesDir: string; seams: { exists?: (path: string) => boolean; owner?: typeof worktreeOwner; };
}): Record<string, { reason: string; ticks: number; }> {
  const path = `${stateDir}/${CLAIM_REFUSALS_FILE}`;
  const before = readJsonObject(path);
  const kept = readJsonObject(`${stateDir}/${KEPT_CLAIMS_FILE}`);
  const after = nextRefusalStreaks(before, readingsOf(offerable, { worktreesDir, kept, seams }));
  if (JSON.stringify(after) !== JSON.stringify(before)) writeJsonObject(path, after);
  return after;
}

function readingsOf(offerable: ReadyRow[], { worktreesDir, kept, seams }: {
  worktreesDir: string; kept: Record<string, { worktree?: string; }>; seams: { exists?: (path: string) => boolean; owner?: typeof worktreeOwner; };
}): Record<string, string | null> {
  const readings: Record<string, string | null> = {};
  for (const row of offerable) readings[subjectRef(row.repoKey, row.number)] = claimRefusalOf(row, { worktreesDir, kept, ...seams });
  return readings;
}

/**
 * The refusal the claim would give this row for a reason that does NOT depend on who claims: its target worktree already
 * exists. The words are `row-claim.ts`'s `worktreeTargetReason`, which this file cannot import (`row-claim` imports
 * `wake`, which imports this), so a test pins the two to the same text. WHAT IT DOES NOT PREDICT: the exact-branch and
 * origin-branch refusals (the second is `rowBranchOrders`' already) -- a row refused for one of those is not reported
 * here, and says so by being offered without ever being reported.
 *
 * A TREE A RELEASE KEPT FOR THIS ROW IS NOT A REFUSAL: the spawner adopts it (`--adopt`, #2470), so the claim lands.
 * The gate cannot see the spawner's refusal (a derived cause is not in the ledger, and `wake.ts` prints it to stderr), so it asks the claim's own question itself. A probe for "everyone is idle" would have fired on a legitimately empty org too.
 * A keyed row's tree is named `wt-<key>-<n>` (`claimNames` in `row-claim.ts`), which this file cannot import.
 * @param row the row being offered
 * @param row.number the row's number
 * @param row.repoKey the key of the repository the row is in, when it is keyed
 * @param options what the refusal is read against
 * @param options.worktreesDir the directory the claim's trees are under
 * @param options.kept the trees a release kept, by row number
 * @param options.exists the existence check for a path, `existsSync` by default
 * @param options.owner reads the session that stamped a tree
 */
export function claimRefusalOf(row: { number: number; repoKey?: string; }, { worktreesDir, kept = {}, exists = existsSync, owner = worktreeOwner }: {
        worktreesDir: string; kept?: Record<string, { worktree?: string; }>; exists?: (path: string) => boolean;
        owner?: typeof worktreeOwner;
    }): string | null {
  const keptTree = kept[String(row.number)]?.worktree;
  if (keptTree !== undefined && exists(keptTree)) return null;
  const tree = `wt-${row.repoKey ? `${row.repoKey}-` : ""}${row.number}`;
  const path = join(worktreesDir, tree);
  if (!exists(path)) return null;
  const who = owner(path);
  return alreadyExistsReason(tree, who);
}

function alreadyExistsReason(tree: string, who: string | null): string {
  return `--worktree=../${tree} ALREADY EXISTS, ${who ? `stamped by \`${who}\`` : "UNSTAMPED (nobody recorded an owner, which is not the same as free)"}. `
    + "Refusing before any write: a claim that went on would act inside a tree it did not create.";
}

/**
 * The streaks after one more tick. KEYED ON THE ROW AND THE REFUSAL TEXT: the same refusal extends the streak, a CHANGED
 * one starts it again at 1, and a row with no refusal this tick (claimed, withdrawn, or its tree gone) is simply not carried.
 *
 * @param before the streaks on disk before this tick
 * @param readings row -> this tick's refusal, or `null` for none
 */
export function nextRefusalStreaks(before: Record<string, { reason: string; ticks: number; }>, readings: Record<string, string | null>): Record<string, { reason: string; ticks: number; }> {
  const after: Record<string, { reason: string; ticks: number; }> = {};
  for (const [row, reason] of Object.entries(readings)) {
    if (reason === null) continue;
    after[row] = { reason, ticks: before[row]?.reason === reason ? before[row].ticks + 1 : 1 };
  }
  return after;
}

type PartitionOptions = {
  rootFiles?: Set<string>;
  openRows?: any[] | null;
  rowBranches?: { branch: string; head: string; row: number; }[] | null;
  branchPrs?: { branch: string; number: number; state: string; }[] | null;
  clock?: { today?: string; nowMs?: number; };
  chairmanRows?: ReadonlySet<number>;
  waitFacts?: WaitFacts | null;
};

type PartitionFacts = {
  today: string;
  nowMs: number;
  onOrigin: ReturnType<typeof branchIndex>;
  replaceable: ReturnType<typeof branchesToReplace>;
  waitFacts: WaitFacts | null | undefined;
  overlap: Parameters<typeof overlapVerdict>[1];
};

type PartitionLedger = { offerable: ReadyRow[]; blocked: { number: number; owner: string | null; reason: string; }[]; yielding: Yielding[]; };

type ReadyRow = {
  number: number;
  repoKey?: string;
  body?: string;
  labels?: ({ name?: string; } | string)[];
  blockedBy?: { nodes?: { number?: number; state?: string; }[]; };
  comments?: { body?: string; }[];
};

/**
 * The unclaimed Ready rows, split into what a session could actually claim right now and what B4 would
 * refuse, with the reason and the row's lane owner.
 *
 * WHY THE GATE ASKS B4 AT ALL, MEASURED 2026-09-18 -- and this is the whole of the change. ALL THREE
 * unclaimed Ready rows (#1452, #1397, #1320) declare `.github/workflows/release.yml`, which open draft
 * #1695 already touches. The gate offered all three every two minutes. `ceo` was woken for #1452, ran
 * sixteen shell commands, rediscovered the refusal, posted it on the row, messaged `product-manager` and
 * stopped -- having re-derived a hold a PRIOR `ceo` session had already recorded. Nothing was wrong with
 * that turn except that it was spent: the refusal is an intersection of two `--json` field lists the
 * gate's own two calls already pay for, knowable before the wake.
 *
 * IT ALSO CORRECTS THE DIAGNOSIS ABOVE. The lane comment in `decide` reads three idle engineers behind
 * laned rows as a LANE problem; re-laning those three rows to `lane:any` would have changed nothing,
 * because an engineer hits the identical B4 refusal. The queue's throughput was one draft's verdict.
 *
 * A BLOCKED ROW IS NOT A DROPPED ROW. The work that frees it is the blocking PR's, and the gate already
 * asks about that PR by its own causes -- so shelving here removes a wake without removing a question.
 * `main` reports every shelving on stderr, and `emptyShelfOrder` names the pool's blocked rows, because a
 * row that vanishes silently is the exact shape of the empty-shelf defect these orders exist to catch.
 *
 *
 *
 *        `rowBranches` is `readRowBranches()`. It DEFAULTS TO ABSENT, which is "not asked or refused":
 *        nothing is shelved for it and every row is offered exactly as it was before #2031, so a tick
 *        that cannot reach `origin` is never worse off than one from before this existed.
 *        `branchPrs` (#3892) is `readBranchPrs()`: a row whose EVERY branch on `origin` has only CLOSED-unmerged pull requests is not shelved for the
 *        branch (see {@link branchesToReplace}) and is offered, with the branches named by `rowOrders`. ABSENT, every such row is shelved as before.
 *        `openRows` (#2493) is every open row the gate read, for the `blockedBy` edges that say whether a HELD PR is
 *        waiting on the row asked about. ABSENT, no held PR is excluded and B4 refuses exactly as before.
 *        It is also where #3475 reads the rows already CLAIMED (`in-progress`), whose Regions hold their files before any pull request
 *        exists: a Ready row sharing a file with one is shelved, naming it. ABSENT, no row is shelved for it.
 *        `chairmanRows` (#4524) is `readChairmanPriority`'s verified set. A row in it is NOT shelved by B4 against a holder that is not itself a chairman row (a claimed
 *        row, or a pull request closing no chairman row): it is offered, and the holder is returned in `yielding` so `decide` can tell it to rebase. Every other
 *        shelving reason binds it as before. ABSENT, no row is the chairman's and B4 refuses exactly as it did.
 *        `clock` is injected the way `partitionFleetBatch` already injects one, and #2113 is why this
 *        path needs one at all: a `Not-before:` may now name an HOUR, so whether a row is offerable can
 *        change within a single day and a test cannot pin that against the host clock.
 *
 * The shelving checks run in this order, and each shelved row says why. A row whose template lacks a section is shelved, not offered: the claim would refuse it, and `incompleteRowOrders` asks somebody to add the section. A row whose branch already sits on `origin` is shelved ahead of every other reason, since offering it as a fresh start costs a whole session's turn. A branch whose pull request was closed unmerged does not shelve the row, because nobody able to act on that shelving would read it. A declared wait shelves the row rather than hiding it, and that includes `answer:<session>`, because `waitingOn` reads it. A `Waiting-for:` line in the body shelves the row only when its condition is false, read against the facts the stale-wait order reads, since a failed read never shelves a row.
 * A claimed row is skipped before anything asks what it waits on, so a session's own unanswered question never holds its row, and a held row is offered to nobody.
 * @param readyRows the Ready rows the gate read
 * @param prFiles the open pull requests with their files
 * @param options what the offer is read against, each field optional
 * @param options.rootFiles the files of the tree the Region paths are read against
 * @param options.openRows every open row the gate read, or absent when not read
 * @param options.rowBranches the branches on `origin` by row, from `readRowBranches`, or absent when not asked
 * @param options.branchPrs the pull requests of those branches, or absent when not asked
 * @param options.clock the day and the time the waits are judged against
 * @param options.clock.today the day as `YYYY-MM-DD`, or today when absent
 * @param options.clock.nowMs the instant in milliseconds, or now when absent
 * @param options.chairmanRows the chairman's verified rows, or absent when there are none
 * @param options.waitFacts the facts the declared waits are read against, or absent
 */
export function partitionUnclaimed(readyRows: any[], prFiles: { number: number; files: string[]; changedFiles: number; closes?: number[]; held?: boolean; }[],
  options?: PartitionOptions): { offerable: any[]; blocked: { number: number; owner: string | null; reason: string; }[]; yielding: Yielding[]; } {
  const facts = partitionFactsOf(prFiles, options);
  const ledger: PartitionLedger = { offerable: [], blocked: [], yielding: [] };
  for (const row of readyRows.filter((ready) => !labelsOf(ready).includes(CLAIM_LABEL))) shelveOrOffer(row, verdictOf(row, facts), ledger);
  return ledger;
}

function partitionFactsOf(prFiles: { number: number; files: string[]; changedFiles: number; closes?: number[]; held?: boolean; }[], options: PartitionOptions | undefined): PartitionFacts {
  const { today = todayIso(), nowMs = Date.now() } = options?.clock ?? {};
  const onOrigin = branchIndex(options?.rowBranches);
  const replaceable = branchesToReplace(options?.rowBranches, options?.branchPrs);
  const blockersOf = blockersFromRows(options?.openRows);
  const claimed = claimedRegionsOf(options?.openRows, options) ?? [];
  return {
    today, nowMs, onOrigin, replaceable,
    waitFacts: options?.waitFacts,
    overlap: { prFiles, claimed, options: { ...options, blockersOf } },
  };
}

function verdictOf(row: ReadyRow, facts: PartitionFacts): { reason: string | null; yielded: Yielding["holders"]; } {
  const shelf = shelfReasonOf(row, facts);
  return shelf === null ? overlapVerdict(row, facts.overlap) : { reason: shelf, yielded: [] };
}

function shelfReasonOf(row: ReadyRow, facts: PartitionFacts): string | null {
  return missingReasonOf(row) ?? pushedReasonOf(row, facts) ?? waitReasonOf(row, facts) ?? unmetWaitReasonOf(row, facts);
}

function missingReasonOf(row: ReadyRow): string | null {
  const missing = missingFieldsOf(row);
  return missing.length > 0 ? `${templateGapText(missing)} -- \`row-claim\` refuses it, and it clears when the section is added` : null;
}

function pushedReasonOf(row: ReadyRow, { onOrigin, replaceable }: PartitionFacts): string | null {
  const pushed = onOrigin.get(Number(row.number)) ?? [];
  return pushed.length > 0 && !replaceable.has(Number(row.number)) ? branchesText(pushed) : null;
}

function waitReasonOf(row: ReadyRow, { today, nowMs }: PartitionFacts): string | null {
  const waiting = waitingOn(row, today, nowMs);
  return waiting ? `${describeWaiting(waiting)} -- declared on the row, and it clears itself` : null;
}

function unmetWaitReasonOf(row: ReadyRow, facts: PartitionFacts): string | null {
  const waitFacts = facts.waitFacts;
  const unmet = waitFacts ? declaredWaitsOf(waitItemOf(row, "row")).waits.find((wait) => conditionHolds(wait, waitFacts) === false) : undefined;
  return unmet ? `Waiting-for: ${unmet.text} is not true yet -- declared on the row, and it clears itself` : null;
}

function shelveOrOffer(row: ReadyRow, { reason, yielded }: { reason: string | null; yielded: Yielding["holders"]; }, ledger: PartitionLedger): void {
  if (reason) {
    ledger.blocked.push({ number: Number(row.number), ...subjectIdentity(row), owner: laneOwnerOf(row), reason });
    return;
  }
  ledger.offerable.push(row);
  if (yielded.length > 0) ledger.yielding.push({ row: Number(row.number), holders: yielded });
}

/**
 * #2493: what blocks a row, answered from the open rows the gate has ALREADY READ -- `blockedBy` rides
 * `readOpenRows`'s call -- so the exclusion costs the gate nothing. `null` for a row not among them (closed, or
 * beyond the read's limit), which the rule reads as "not excluded".
 * @param openRows the open rows the gate read, or null when none were
 */
export function blockersFromRows(openRows: any[] | null | undefined): (row: number) => number[] | null {
  const byNumber = new Map((openRows ?? []).map((r) => [Number(r?.number), r]));
  return (number) => {
    const found = byNumber.get(number);
    return found ? (found.blockedBy?.nodes ?? []).map((n: any) => Number(n.number)) : null;
  };
}

/**
 * The template sections this row's body does not state, `[]` when it is complete OR WHEN THE BODY WAS NOT READ.
 * A row with no string `body` is "not asked", never "asked and empty": `readReadyRows` always requests it, so a
 * caller that lacks it (a fixture, a future read) must not shelve the whole queue on an absence.
 * @param row the ready row whose body is read
 */
function missingFieldsOf(row: any): string[] {
  return typeof row?.body === "string" ? missingTemplateFields(row.body) : [];
}

/**
 * One order to `product-manager` per offered row whose claim has been refused `UNCLAIMABLE_AFTER_TICKS` ticks running, QUOTING
 * the refusal. THE DISCRIMINATOR CARRIES THE REFUSAL'S DIGEST, which is what `emptyShelfOrder`'s count is for it: the order
 * stops repeating while the answer is unchanged, and a refusal that changes (a different owner stamped the tree) is a new
 * question and re-fires. It stops altogether when the row is claimed or leaves the shelf, because `offerable` no longer holds it.
 * `streaks` ABSENT MEANS NOT ASKED and carries no default here, for `rowBranches`'s reason: `decide` sits on its complexity limit.
 */
export function unclaimableRowOrders(offerable: any[], streaks: Record<string, { reason: string; ticks: number; }> | undefined): { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; }[] {
  return offerable.flatMap((row) => unclaimableOrderFor(row, streaks)).slice(0, MAX_ROW_ORDERS_PER_TICK);
}

function unclaimableOrderFor(row: ReadyRow, streaks: Record<string, { reason: string; ticks: number; }> | undefined) {
  const ref = subjectRef(row.repoKey, row.number);
  const seen = streaks?.[ref];
  if (seen === undefined || seen.ticks < UNCLAIMABLE_AFTER_TICKS) return [];
  return [unclaimableOrder(row, ref, seen)];
}

function unclaimableOrder(row: ReadyRow, ref: string, seen: { reason: string; ticks: number; }) {
  const discriminator = `${ref}-${digestOf(seen.reason)}`;
  return {
    session: "product-manager",
    cause: "ready-row-unclaimable",
    subject: `row-${ref}`,
    discriminator,
    prompt: unclaimablePrompt(row, seen),
    causeKey: `product-manager/ready-row-unclaimable/${discriminator}`,
  };
}

function unclaimablePrompt(row: ReadyRow, seen: { reason: string; ticks: number; }): string {
  return `Ready row ${subjectMention(row)} CANNOT BE CLAIMED: the gate has offered it to the engineers and the claim has `
    + `refused it on ${seen.ticks} consecutive ticks. The refusal, quoted:\n\n> ${seen.reason}\n\n`
    + "Nobody can act on this but whoever stocks the queue, and nothing else will tell you: an offer the claim refuses is "
    + "logged and retried, and `ready-queue-empty` stays silent while the row sits in the pool.\n"
    + "Find out whose tree it is (`pnpm run worktree:whose <path>`) and whether that session still holds the row. A "
    + "live holder whose row lost its claim label needs the label back; a leftover tree whose work is merged and clean "
    + "goes with `pnpm run worktrees:prune` (never `rm -rf`), which names and leaves any dirty one; a tree with unpushed "
    + "work is that session's to finish. If none of that fits, take the row off the shelf (`" + BLOCKED_LABEL + "`, with what would "
    + "clear it) so the engineers stop being offered it.";
}

/**
 * One order per unclaimed Ready row whose body lacks a required template section (#2791) -- the SPOKEN half of
 * what `partitionUnclaimed` withholds, so a shelved row is never a silent one.
 *
 * THE ROW IS THE STATE. The key carries the missing sections, so the order stops the moment the section is
 * added and a second one appears if a different section is later removed. Routed to the lane owner, else
 * `product-manager`, who owns filing, amendments and promotion: the remedy is one `## <Field>` heading
 * with real content under it, and the claim refuses until it exists.
 *
 * A JUDGMENT CAUSE for `row-branch-unshipped`'s reason -- the answer is durable, so an action cause's expiry
 * would re-ask an unchanged row.
 *
 * INCIDENT BEHIND THE ORDER'S TEXT (moved out of it, #3444: the agent reading the order cannot use it):
 * measured 2026-09-30 on #2729 and #2730: both sat `ready` for ~38h behind exactly that refusal while the queue read as stocked and
 * `ready-queue-empty` never fired.
 *
 * @param readyRows the `ready` rows (`readReadyRows`)
 */
export function incompleteRowOrders(readyRows: any[]): {
    session: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
}[] {
  const orders = [];
  const oldestFirst = [...readyRows].sort((a, b) => Number(a.number) - Number(b.number));
  for (const row of oldestFirst) {
    orders.push(...incompleteOrderFor(row));
    if (orders.length >= MAX_ROW_ORDERS_PER_TICK) break;
  }
  return orders;
}

function incompleteOrderFor(row: ReadyRow) {
  if (sessionOf(row) || labelsOf(row).includes(CLAIM_LABEL)) return [];
  const missing = missingFieldsOf(row);
  if (missing.length === 0) return [];
  return [incompleteOrder(row, missing)];
}

function incompleteOrder(row: ReadyRow, missing: string[]) {
  const owner = laneOwnerOf(row) ?? "product-manager";
  const subject = `row-${subjectRef(row.repoKey, row.number)}`;
  return {
    session: owner,
    cause: "ready-row-incomplete",
    subject,
    discriminator: missing.join("+"),
    prompt: incompletePrompt(row, missing),
    causeKey: `${owner}/ready-row-incomplete/${subject}/${missing.join("+")}`,
  };
}

function incompletePrompt(row: ReadyRow, missing: string[]): string {
  return `Row ${subjectMention(row)} reads \`${READY_LABEL}\` and unclaimed, but ${templateGapText(missing)}, `
    + "so `row-claim` REFUSES every claim on it (`NOT CLAIMED: ... is missing <section>`). The gate has "
    + "STOPPED offering it and no longer counts it as Ready stock, so a row stuck behind this "
    + "refusal cannot make the queue read as stocked.\n"
    + "ADD THE SECTION, or take the label off: a `## <Field>` heading with real content under it "
    + "(`Region`, `Acceptance`, `Open-check`). This order stops by itself once the body is complete.";
}

export { rowBranchOrders } from "../cause-parts/row-branch-orders.ts";
export { closesUnresolvedOrders, closesUnresolvedPrs } from "../cause-parts/closes-unresolved-orders.ts";
