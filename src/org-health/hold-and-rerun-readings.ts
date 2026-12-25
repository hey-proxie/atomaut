import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { isAppLogin, spenderPhraseFor } from "../gh-ledger/top-spender.ts";
import { attempt } from "../lib/attempt.ts";
import { GITHUB_ROLES, homeHostConfig, roleIdentity } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";
import { APPROVED_DIRTY_MINUTES, APPROVED_DIRTY_SIGNAL, HOLDS_PER_PR, HOLDS_PER_PR_SIGNAL, SAME_WAY_RERUN_SIGNAL } from "./claim-and-tick-readings.ts";
import type { DirtyPr, PoolReading } from "./claim-and-tick-readings.types.ts";
import { MAX_NAMED, MS_PER_MINUTE, POOL_LOW_FRACTION, SIGNALS, ageText, clear, hourOf, unknown } from "./thresholds.ts";
import type { Reading } from "./index.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type {
  ApprovedDirtyInput, ApprovedDirtyReadingInput, ApprovedRequiredInput, ApprovedRequiredPr, ApprovedRequiredReadingInput, HoldsPerPrInput, HostLookup, LedgerPathsInput,
  PoolLowInput, RerunFailure, RerunPr, SameWayRerunInput, SessionPrOutsideInput, SessionPrOutsideReadingInput, SpenderLookup, SpenderOfAccountInput,
  SpenderWithoutHostInput,
} from "./hold-and-rerun-readings.types.ts";

const DIRTY_WINDOW_MS = APPROVED_DIRTY_MINUTES * MS_PER_MINUTE;

/**
 * The three readings when the switch is decided on; NONE when it is OFF or undecided here, which is what makes the shipped-OFF change a no-op.
 *
 * @param given the switch's decision and the three lists
 * @param given.now the clock reading, in milliseconds
 * @param given.enabled the switch's decision
 * @param given.prs the open pull requests, or `null` for a refused read
 * @param given.holds the hold counts, or `null` for a refused read
 * @param given.reruns the runs on each pull request's head, or `null` for a refused read
 */
export function approvedDirtyReadings({ now, enabled, prs, holds, reruns }: ApprovedDirtyInput): Reading[] {
  if (!enabled) return [];
  return [approvedDirtyReading({ now, prs }), holdsPerPrReading({ holds }), sameWayRerunReading({ reruns })];
}

/**
 * SIGNAL C: THE LAST TWO RUNS ON A HEAD FAILED THE SAME JOBS. A rerun that fails the way the last one did is the code's failure, not a flake, so another rerun answers nothing.
 *
 * @param given the runs on each pull request's head
 * @param given.reruns the runs per pull request, or `null` for a refused read
 */
export function sameWayRerunReading({ reruns }: SameWayRerunInput): Reading {
  const signal = SAME_WAY_RERUN_SIGNAL;
  if (reruns === null) return unknown(signal, "the runs on the pull requests' heads could not be read");
  const tripped = rerunsThatFailedTheSameWay(reruns);
  if (tripped.length === 0) return clear(signal);
  const named = tripped.slice(0, MAX_NAMED).map(({ pr, jobs }) => `#${pr.number} (${jobs.join(", ")})`);
  const more = tripped.length > MAX_NAMED ? `, and ${tripped.length - MAX_NAMED} more` : "";
  return { signal, status: "tripped", firstTrippedAt: null, discriminator: `${signal}:${tripped.map(({ pr }) => pr.number).map(String).toSorted(compareCodeUnits).join(",")}`,
    detail: `${tripped.length} PR(s) whose last two runs on the head failed the same jobs: ${named.join("; ")}${more}` };
}

/**
 * The failing jobs of a run as one key, sorted, so the same set of jobs has the same key whatever order GitHub listed them in.
 * @param jobs the names of the failing jobs
 */
const jobsKey = (jobs: string[]): string => jobs.toSorted(compareCodeUnits).join("\n");

function rerunsThatFailedTheSameWay(reruns: RerunPr[]): RerunFailure[] {
  const tripped: RerunFailure[] = [];
  for (const pr of reruns) {
    const last = pr.attempts.slice(-2);
    if (last.length === 2 && last[0].length > 0 && jobsKey(last[0]) === jobsKey(last[1])) tripped.push({ pr, jobs: last[1].toSorted(compareCodeUnits) });
  }
  return tripped;
}

/**
 * SIGNAL B: A PULL REQUEST CARRYING `HOLDS_PER_PR` OR MORE HOLDS AT ONCE. Each hold is someone's stop on it, and a pile of them is a PR nobody is moving.
 *
 * @param given the hold count of each open pull request
 * @param given.holds the counts, or `null` for a refused read
 */
export function holdsPerPrReading({ holds }: HoldsPerPrInput): Reading {
  const signal = HOLDS_PER_PR_SIGNAL;
  if (holds === null) return unknown(signal, "the pull requests' hold labels could not be read");
  const tripped = holds.filter((pr) => pr.holds >= HOLDS_PER_PR);
  if (tripped.length === 0) return clear(signal);
  const named = tripped.slice(0, MAX_NAMED).map((pr) => `#${pr.number} (${pr.holds} holds)`);
  const more = tripped.length > MAX_NAMED ? `, and ${tripped.length - MAX_NAMED} more` : "";
  return { signal, status: "tripped", firstTrippedAt: null, discriminator: `${signal}:${tripped.map((pr) => pr.number).map(String).toSorted(compareCodeUnits).join(",")}`,
    detail: `${tripped.length} PR(s) carry ${HOLDS_PER_PR} or more holds at once: ${named.join("; ")}${more}` };
}

/**
 * SIGNAL A: AN APPROVED PULL REQUEST IS DIRTY AND NOBODY IS REBASING IT. `org-health` never read the merge state, so approved pull requests sat DIRTY behind a red PR with no signal naming them.
 *
 * @param given the clock and the open pull requests
 * @param given.now the clock reading, in milliseconds
 * @param given.prs the open pull requests, or `null` for a refused read
 */
export function approvedDirtyReading({ now, prs }: ApprovedDirtyReadingInput): Reading {
  const signal = APPROVED_DIRTY_SIGNAL;
  if (prs === null) return unknown(signal, "the open pull requests could not be read");
  const tripped = prs.filter((pr) => isDirtyFinding(pr, now)).toSorted((a, b) => (a.dirtySince as number) - (b.dirtySince as number));
  if (tripped.length === 0) return noDirtyFindingReading(prs, now);
  const first = (tripped[0].dirtySince as number) + DIRTY_WINDOW_MS;
  const named = tripped.slice(0, MAX_NAMED).map((pr) => `#${pr.number} (DIRTY ${ageText(pr.dirtySince as number, now)})`);
  const more = tripped.length > MAX_NAMED ? `, and ${tripped.length - MAX_NAMED} more` : "";
  return { signal, status: "tripped", firstTrippedAt: first, discriminator: `${signal}@${hourOf(first)}`,
    detail: `${tripped.length} approved PR(s) DIRTY over ${APPROVED_DIRTY_MINUTES} min with no push to their head since: ${named.join("; ")}${more}` };
}

function noDirtyFindingReading(prs: DirtyPr[], now: number): Reading {
  const signal = APPROVED_DIRTY_SIGNAL;
  const undated = prs.filter((pr) => isApprovedDirty(pr) && pr.dirtySince === null);
  if (undated.length > 0) return unknown(signal, `${undated.length} approved PR(s) are DIRTY and no tick has seen when they went DIRTY, so how long they have been DIRTY is not known`);
  const unpushed = prs.filter((pr) => isPushUnknown(pr, now));
  return unpushed.length === 0 ? clear(signal) : unknown(signal, `${unpushed.length} approved PR(s) have been DIRTY over ${APPROVED_DIRTY_MINUTES} min and their head push time is not known, so whether they were pushed inside the window is not known`);
}

/**
 * An approved pull request that has been DIRTY for MORE than the window, with no push to its head inside that window: a push inside it is a rebase in progress, and the reading waits for it.
 *
 * @param pr the pull request
 */
function isApprovedDirty(pr: DirtyPr): boolean {
  return pr.approved && pr.mergeStateStatus === "DIRTY";
}

/**
 * Past the window, but whether its head was pushed inside it is not known: an unread push time is not a push-free head, so it is unknown and never a finding.
 *
 * @param pr the pull request
 * @param now the clock reading, in milliseconds
 */
function isPushUnknown(pr: DirtyPr, now: number): boolean {
  return isApprovedDirty(pr) && pr.dirtySince !== null && now - pr.dirtySince > DIRTY_WINDOW_MS && pr.headPushedAt === null;
}

function isDirtyFinding(pr: DirtyPr, now: number): boolean {
  if (!isApprovedDirty(pr) || pr.dirtySince === null || now - pr.dirtySince <= DIRTY_WINDOW_MS) return false;
  return pr.headPushedAt !== null && pr.headPushedAt <= now - DIRTY_WINDOW_MS;
}

export const APPROVED_REQUIRED_FLAG = "health.approvedRequired";
/** How long an approved pull request may stay held at `REVIEW_REQUIRED` before it is a finding. */
export const APPROVED_REQUIRED_MINUTES = 10;
/** The class is not in `SIGNALS`, because an order of an unregistered class falls to the suppression table's default, which pages. */
export const APPROVED_REQUIRED_SIGNAL = "approved-pr-review-required";

const APPROVED_REQUIRED_WINDOW_MS = APPROVED_REQUIRED_MINUTES * MS_PER_MINUTE;

/**
 * The reading when the switch is decided on; NONE when it is OFF, which is what makes the shipped-OFF change a no-op.
 *
 * @param given the switch's decision and the pull requests
 * @param given.now the clock reading, in milliseconds
 * @param given.enabled the switch's decision
 * @param given.prs the open pull requests, or `null` for a refused read
 */
export function approvedRequiredReadings({ now, enabled, prs }: ApprovedRequiredInput): Reading[] {
  if (!enabled) return [];
  return [approvedRequiredReading({ now, prs })];
}

/**
 * SIGNAL D: AN APPROVED PULL REQUEST IS HELD AT `REVIEW_REQUIRED` PAST THE WINDOW. The approval is on the head and is not counting, which is a permission or a rule excluding the approver, not a red check. An approval that does not count toward the merge rule is not a red check, so no other reading names it.
 *
 * @param given the clock and the open pull requests
 * @param given.now the clock reading, in milliseconds
 * @param given.prs the open pull requests, or `null` for a refused read
 */
export function approvedRequiredReading({ now, prs }: ApprovedRequiredReadingInput): Reading {
  const signal = APPROVED_REQUIRED_SIGNAL;
  if (prs === null) return unknown(signal, "the open pull requests' review decisions could not be read");
  const tripped = prs.filter((pr) => isHeldFinding(pr, now)).toSorted((a, b) => (a.heldSince as number) - (b.heldSince as number));
  if (tripped.length === 0) return noHeldFindingReading(prs);
  const first = (tripped[0].heldSince as number) + APPROVED_REQUIRED_WINDOW_MS;
  const named = tripped.slice(0, MAX_NAMED).map((pr) => `#${pr.number} (approved by ${pr.approvers.join(", ")}, held ${ageText(pr.heldSince as number, now)})`);
  const more = tripped.length > MAX_NAMED ? `, and ${tripped.length - MAX_NAMED} more` : "";
  return { signal, status: "tripped", firstTrippedAt: first, discriminator: `${signal}@${hourOf(first)}`,
    detail: `${tripped.length} approved PR(s) held at REVIEW_REQUIRED over ${APPROVED_REQUIRED_MINUTES} min with an approval on their head that does not count toward the merge rule: ${named.join("; ")}${more}` };
}

function noHeldFindingReading(prs: ApprovedRequiredPr[]): Reading {
  const signal = APPROVED_REQUIRED_SIGNAL;
  const undated = prs.filter((pr) => isApprovedRequired(pr) && pr.heldSince === null);
  return undated.length === 0 ? clear(signal) : unknown(signal, `${undated.length} approved PR(s) are held at REVIEW_REQUIRED and no tick has seen when they started to be held, so how long they have been held is not known`);
}

/**
 * Approved on its head and held at `REVIEW_REQUIRED`: the state that is a finding once it has stood past the window. A closed or merged pull request is not held.
 *
 * @param pr the pull request
 */
function isApprovedRequired(pr: ApprovedRequiredPr): boolean {
  return pr.open && pr.reviewDecision === "REVIEW_REQUIRED" && pr.approvers.length > 0;
}

function isHeldFinding(pr: ApprovedRequiredPr, now: number): boolean {
  return isApprovedRequired(pr) && pr.heldSince !== null && pr.heldHead === pr.head && now - pr.heldSince > APPROVED_REQUIRED_WINDOW_MS;
}

/**
 * The reading when `reviews.outsideSessionPr` is ON; NONE when it is OFF, so the shipped-OFF change adds no order to any tick.
 *
 * @param given the switch's decision and the pull requests
 * @param given.now the clock reading, in milliseconds
 * @param given.enabled the switch's decision
 * @param given.prs the pull requests classed OUTSIDE, or `null` for a refused read
 */
export function sessionPrOutsideReadings({ now, enabled, prs }: SessionPrOutsideInput): Reading[] {
  if (!enabled) return [];
  return [sessionPrOutsideReading({ now, prs })];
}

/**
 * THE NAMED READING OF `session-pr-classed-outside`: a pull request classed OUTSIDE for `SESSION_PR_OUTSIDE_MINUTES` trips, named by author and session, so `ceo` reads whose it is.
 *
 * @param given the clock and the pull requests classed OUTSIDE
 * @param given.now the clock reading, in milliseconds
 * @param given.prs the pull requests classed OUTSIDE, or `null` for a refused read
 */
export function sessionPrOutsideReading({ now, prs }: SessionPrOutsideReadingInput): Reading {
  const signal = MACHINERY_SIGNALS.SESSION_PR_CLASSED_OUTSIDE;
  if (prs === null) return unknown(signal, "the open pull requests could not be read, so the ones classed OUTSIDE are not known");
  const window = SESSION_PR_OUTSIDE_MINUTES * MS_PER_MINUTE;
  const tripped = prs.filter((pr) => now - pr.since >= window).toSorted((a, b) => a.since - b.since);
  if (tripped.length === 0) return clear(signal);
  const first = tripped[0].since + window;
  const named = tripped.slice(0, MAX_NAMED).map((pr) => `#${pr.number} by ${pr.author} as ${pr.session}, ${Math.floor((now - pr.since) / MS_PER_MINUTE)} min`);
  const more = tripped.length > MAX_NAMED ? `, and ${tripped.length - MAX_NAMED} more` : "";
  return { signal, status: "tripped", firstTrippedAt: first, discriminator: `${signal}@${hourOf(first)}`,
    detail: `${tripped.length} same-repository PR(s) with a session: label classed OUTSIDE for ${SESSION_PR_OUTSIDE_MINUTES} min or more: ${named.join("; ")}${more}` };
}

/**
 * SIGNAL 11: A POOL IS BELOW `POOL_LOW_FRACTION` OF ITS LIMIT. A session that meets an exhausted pool sleeps on the reset, so the reading names the account, the pool and the reset, because "low"
 * with no window is not a measurement.
 *
 * A POOL AT EXACTLY THE FRACTION IS NOT RAISED (at or above clears), and a limit of 0 is unread and never a divide. Keyed on the account, the pool and the
 * reset time, so one spent window is one signal however many ticks it lasts and the next window starts a new one.
 *
 * A LOW POOL NAMES ITS SPENDER: for a GRAPHQL pool the detail adds who spent that account's last hour, off the `plugins/github/wrapper/gh` ledger beside the config this tick ran under
 * (`spenderOf`; the default reads it). "Low" with no name is a signal nobody can act on. Only the DETAIL carries it:
 * the discriminator is unchanged, so one spent window is still one signal. A ledger that cannot be read leaves the detail as it was and says so, never a guess.
 *
 * THE SENTENCE STATES THE POOL'S OWN USED POINTS (`limit - remaining`) beside the ledger's total and the share of them the ledger accounts for, and says so when
 * that is under 90%. `poolLowReading` hands `spenderOf` the used points; the sentence is built where the ledger's total is (`gh-ledger/top-spender.ts` `spenderPhraseFor`).
 *
 * @param given the pools read this tick and the spender lookup
 * @param given.pools the pools read this tick, or `null` when none was read
 * @param given.spenderOf names an account's spender, given the points it used
 */
export function poolLowReading({ pools, spenderOf = (account, used) => ledgerSpender(account, homeHostConfig, used) }: PoolLowInput): Reading {
  if (pools === null) return unknown(SIGNALS.POOL_LOW, "no API pool was read this tick");
  const low = pools.filter((p) => p.limit > 0 && p.remaining / p.limit < POOL_LOW_FRACTION).toSorted((a, b) => `${a.account}/${a.resource}`.localeCompare(`${b.account}/${b.resource}`));
  if (low.length === 0) return clear(SIGNALS.POOL_LOW);
  const named = low.slice(0, MAX_NAMED).map((p) => `${p.account ?? "an unnamed account"}'s ${p.resource} pool has ${p.remaining} of ${p.limit} left`
    + ` (${Math.round((p.remaining / p.limit) * 100)}%), resetting ${p.resetAt ?? "at a time the answer did not give"}`);
  const key = low.map((p) => `${p.account}/${p.resource}/${p.resetAt}`).join(",");
  return { signal: SIGNALS.POOL_LOW, status: "tripped", firstTrippedAt: null, discriminator: `${SIGNALS.POOL_LOW}@${key}`,
    detail: `${low.length} API pool(s) are below ${Math.round(POOL_LOW_FRACTION * 100)}% of their limit: ${named.join("; ")}${spendersOf(low, spenderOf)}` };
}

/** The config directory `plugins/github/wrapper/gh` writes this process's ledger under: the one `gh` itself reads, else the default. */
const ledgerDirectory = (): string => process.env.GH_CONFIG_DIR ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "gh");

/**
 * @param host the host config
 * @returns the reviewer's `gh` config directory, `<home>/reviewer/gh`
 */
export const reviewerGhDirectory = (host: HostConfig): string => join(host.home, "reviewer", "gh");

/**
 * A config directory that exists and holds no `gh-calls.tsv` has had no call written to it, which is a ledger with nothing in it; a directory that is not there is unread.
 *
 * @param path the ledger file's path
 */
const readLedgerFile = (path: string): string => (existsSync(dirname(path)) && !existsSync(path) ? "" : readFileSync(path, "utf8"));

/**
 * @param host the host config
 * @returns the roles `host.json` declares as `github-apps`
 */
const declaredAppRoles = (host: HostConfig): string[] => GITHUB_ROLES.filter((role) => roleIdentity(host, role).mode === "github-apps");

export function ledgerSpender(account: string, hostOf: HostLookup = homeHostConfig, used?: number): string | null {
  const ownDirectory = ledgerDirectory();
  const host = attempt(hostOf);
  if (!host.ok) return spenderWithoutHost({ account, ownDirectory, used }, host.error);
  return spenderOfAccount({ account, host: host.value, ownDir: ownDirectory, used });
}

/**
 * The sentence for `account` when the host declaration could not be read (`cause`): an ordinary account still has this process's own ledger in `ownDirectory`,
 * `used` calls and all, but an App's role cannot be named from nothing.
 *
 * @param given the account, its own ledger folder and the amount it used
 * @param given.account the account's login
 * @param given.ownDirectory this process's own config directory
 * @param given.used the amount the account used, when known
 * @param cause the error the host declaration raised
 */
function spenderWithoutHost({ account, ownDirectory, used }: SpenderWithoutHostInput, cause: unknown): string | null {
  if (isAppLogin(account)) return `${account} is an App and the host declaration that names its role could not be read (${(cause as Error).message}), so its spender is UNREADABLE`;
  return spenderPhraseFor({ ledgers: [join(ownDirectory, "gh-calls.tsv")], login: account, read: readLedgerFile, used });
}

/**
 * The spender sentence for ONE pool's login: an account is read from its own ledger line name, an App (`<slug>[bot]`) from the `app:<role>` lines of the role that
 * owns it, and both from every ledger `ledgerPathsOf` names. `read` is the seam a test uses.
 *
 * @param given the account, its host and the folders its ledgers are read from
 * @param given.account the pool's login
 * @param given.host the host config
 * @param given.ownDir this process's own config directory
 * @param given.now the clock reading, in milliseconds, if known
 * @param given.read reads a ledger file's text
 * @param given.used the amount the account used, when known
 */
export function spenderOfAccount({ account, host, ownDir, now, read = readLedgerFile, used }: SpenderOfAccountInput): string | null {
  return spenderPhraseFor({ ledgers: ledgerPathsOf({ host, ownDir }), login: account, appRoles: declaredAppRoles(host), now, read, used });
}

/**
 * EVERY LEDGER A DECLARED ROLE'S CALLS ARE WRITTEN TO: this process's own config directory and the workers', leads' and reviewer's (`plugins/github/wrapper/gh` routes a role to
 * whichever of them its session runs under, and `app:<role>` lines are in each). A directory that does not exist is not a ledger of this host and is left out; this
 * process's own stays, so a ledger it cannot read is still said. The reviewer's is `wake.ts`'s `REVIEWER_GH_CONFIG_DIR`, derived from `home` because `wake.ts` imports
 * this file; `org-health-app-spender.test.ts` pins the two together.
 * @param given the host and this process's own config directory
 * @param given.host the host config
 * @param given.ownDir this process's own config directory
 * @returns the `gh-calls.tsv` paths, each once
 */
export function ledgerPathsOf({ host, ownDir }: LedgerPathsInput): string[] {
  const directories = [ownDir, join(host.gh.workers, "gh"), join(host.gh.leads, "gh"), reviewerGhDirectory(host)].map((directory) => resolve(directory));
  return [...new Set(directories)].filter((directory) => directory === resolve(ownDir) || existsSync(directory)).map((directory) => join(directory, "gh-calls.tsv"));
}

/**
 * `. Spender: ...` for each low GRAPHQL pool whose account is named, else "". An account the ledger cannot say anything of reads `UNREADABLE`, because the omission would look
 * like a clean answer.
 *
 * An account's used points are its first low graphql pool's, since one account has one graphql pool per reset window and this reading keys on the window.
 *
 * @param low the low pools
 * @param spenderOf names an account's spender, given the points it used
 */
function spendersOf(low: PoolReading[], spenderOf: SpenderLookup): string {
  const graphql = low.filter((p) => p.resource === "graphql" && p.account !== null);
  const accounts = [...new Set(graphql.map((p) => (p.account as string)))];
  if (accounts.length === 0) return "";
  const usedOf = (a: string) => { const p = graphql.find((q) => q.account === a) as PoolReading; return p.limit - p.remaining; };
  return `. Spender: ${accounts.map((a) => spenderOf(a, usedOf(a)) ?? `${a}'s call ledger could not be read, so the spender is UNREADABLE`).join("; ")}`;
}

/**
 * The signals every machinery change may name. `Health-signals:` is checked against this list, so a signal the gate does not record cannot be promised. A signal the tick could not read is `null`, which is not zero and is never counted as clean.
 */
export const MACHINERY_SIGNALS = Object.freeze({
  CLAIMS_REFUSED: "claims-refused",
  BLIND_TICKS: "blind-ticks",
  WAKES_HELD: "wakes-held",
  APPROVED_UNQUEUED: "approved-unqueued",
  INCIDENTS_NOT_REAL: "incidents-not-real",
  RATE_LIMIT_REFUSALS: "rate-limit-refusals",
  RELEASE_FAILURES: "release-failures",
  OWNERLESS_PR_UNREACHED: "ownerless-pr-unreached",
  EJECTED_NETWORK_NOT_REQUEUED: "ejected-network-not-requeued",
  GH_AUTHOR_FALLBACK: "gh-author-fallback",
  VERDICT_WRITTEN_UNDELIVERED: "verdict-written-undelivered",
  CONFLICTING_PR_WORKER_IDLE: "conflicting-pr-worker-idle",
  SESSION_PR_CLASSED_OUTSIDE: "session-pr-classed-outside",
  BOARD_TRUTH: "board-disagrees-with-reality",
});
/** How long a same-repository pull request with a `session:` label may be classed OUTSIDE before `session-pr-classed-outside` counts it. */
export const SESSION_PR_OUTSIDE_MINUTES = 10;
