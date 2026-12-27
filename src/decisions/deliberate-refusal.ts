/**
 * Keep this in its own file: `closes-mismatch-check.ts` is imported by the work gate's reads, and this file imports the merge guard, so putting both in one file made an import cycle that left `work-gate/reads.ts` asking for its own budget before it was initialised.
 */
import { readFileSync } from "node:fs";
import { acceptanceSourceOf } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { readSwitches } from "./decision-provider.ts";
import { printDiagnostic, processState } from "../routes/triage-provider.ts";
import { sourceLine } from "../specs/acceptance-file.ts";
import { APPROVALS_UNREAD, lookup, lookupClosingIssues, lookupRecentClosesPrs } from "../merge-guard/lookups.ts";
import { mergeSafetyVerdict, lookupTestsFirstFacts } from "../merge-guard/safety-verdict.ts";
import { approvalFactsOf } from "../ticket-port/approval-reads.ts";
import { addedFilesTextOf, branchRefTextOf, defaultBranchFileTextOf, fileAtTextOf, pullTextOf } from "../ticket-port/deliberate-refusal-reads.ts";
import { ORG_LOGINS } from "../messaging/sources/readers.ts";
import type {
  AcceptanceFacts, ClaimedFacts, DeliberateRefusal, GhPull, HeadOf, LabelLike, PullFacts, RefusalSwitchesOptions, RunCommand, SafetyVerdict, VerdictCall, VerdictNeed,
} from "./deliberate-refusal.types.ts";
import {
  closesVerdictOf, lookupClaimedRowsOfTrackers, lookupOpenClaimedRows, trackerReposFor,
} from "../closes-mismatch-check-program.ts";
import type { ClosesFacts } from "../closes-mismatch-check.types.ts";
import { factOf } from "../lib/unreadable.ts";

/**
 * The key in a project's `.agent-org/decisions.json` that lets agent-org ask, from outside the project, what its `deliberateRefusals` job asks.
 * Absent is off; on is shadow mode, where the verdict is recorded and blocks nothing.
 */
export const OUTSIDE_REFUSALS_FLAG = "outside.refusals";

/**
 * Is the outside home of the deliberate refusals switched on for the project whose `decisions.json` is at `switchesPath`? Only the literal `true` is on.
 * @param switchesPath the project's `decisions.json`
 * @param options the seams the switches are read through, each defaulted
 * @param options.read the file reader, the real one unless a test swaps it
 * @param options.diagnostic where a file that cannot be used is reported
 * @param options.state the process-wide state, used when a caller passes none, so the key is read once per process
 */
export function outsideRefusalsOn(switchesPath: string, { read = readFileSync, diagnostic = printDiagnostic, state = processState }: RefusalSwitchesOptions = {}): boolean {
  return (readSwitches(switchesPath, { diagnostic, state, read }) as Record<string, boolean | undefined>)[OUTSIDE_REFUSALS_FLAG] === true;
}

export type { DeliberateRefusal, DeliberateRefusalReads } from "./deliberate-refusal.types.ts";


const tipOf = (repository: string, run: RunCommand, branch: string): string | null =>
  lookup(() => {
    const sha = JSON.parse(branchRefTextOf(repository, branch, run)).object?.sha;
    return typeof sha === "string" && sha !== "" ? sha : null;
  });

/**
 * Asks one pull request what a11ign's `deliberateRefusals` job refused, before the host arms it. The arming door asks the hold alone, so a head that is not the branch's tip, or a `Closes` GitHub would not honour, would otherwise pass.
 * The verdicts are the job's own, not copies, so a reason says what a11ign's log said. `cannot-ask` is a refusal to arm, because a read that failed is not a pull request that passed.
 * Only agent pull requests are asked: an outside contributor never meets the org's process, so a fork head or a non-org author is `clear`. The author is the pull request's own `user.login`, because the branch name and the body are the author's to write.
 * A caller that already holds the author spares an outside pull request every read, and a pull request that is not open asks nothing, as there is nothing left to arm.
 * @param pr the pull request and the caller's `gh` the verdict is asked with
 * @param pr.number the pull request's number
 * @param pr.repo the repository, as `owner/name`
 * @param pr.run the caller's own `gh`, so the identity and the call census are the caller's
 * @param pr.author the login the caller already read, used only to say "no org identity" sooner, never "an org identity" (the pull request's own `user.login` decides that)
 * @param pr.reads the branch-tip and `Closes` facts reads, injectable for a test
 */
export function deliberateRefusalVerdict({ number, repo, run, author: knownAuthor, reads = {} }: VerdictCall): DeliberateRefusal {
  if (isOutsideAuthor(knownAuthor)) return { kind: "clear" };
  const read = pullOrRefusal(repo, number, run);
  if (read.refusal !== undefined) return read.refusal;
  if (doesNeedNoRefusal(read.pull, authorOf(read.pull))) return { kind: "clear" };
  const { sha: headSha, ref: headRef } = headOf(read.pull);
  if (headSha === "" || headRef === "") return { kind: "cannot-ask", why: `#${number} names no head commit or branch, so whether it may merge is unknown` };
  const body = typeof read.pull.body === "string" ? read.pull.body : "";
  return verdictOf({ number, repo, run, headSha, headRef, prLabels: labelNames(read.pull), author: authorOf(read.pull), body, reads });
}

function pullOrRefusal(repository: string, number: number | string, run: RunCommand) {
  try {
    return { pull: JSON.parse(pullTextOf(repository, number, run)), refusal: undefined };
  } catch (error) {
    return { refusal: { kind: "cannot-ask", why: `could not read #${number} to ask whether it may merge: ${String((error as Error)?.message ?? error).split("\n", 1)[0].slice(0, 160)}` } satisfies DeliberateRefusal };
  }
}

/**
 * The verdict the two reads earn: the merge-safety verdict's refusal first, then the `Closes` comparison's, or `clear` when both pass. PURE.
 * @param need what the verdicts are asked with
 * @param need.number the pull request's number
 * @param need.repo `repo` is `owner/name`
 * @param need.run the caller's own `gh`
 * @param need.headSha the head's commit
 * @param need.headRef the head's branch
 * @param need.prLabels the pull request's label names, or null
 * @param need.author the pull request's own author
 * @param need.body the pull request's body
 * @param need.reads the branch-tip and `Closes` facts reads
 * @returns the verdict
 */
function verdictOf(need: VerdictNeed): DeliberateRefusal {
  const { number, repo, run, headSha, headRef, author, body, reads } = need;
  const safety = safetyVerdictOf(need);
  if (safety.code !== 0) return { kind: safety.code === 1 ? "refused" : "cannot-ask", why: safety.reasons.join("\n") };
  const pullFacts: PullFacts = { number: Number(number), repo, headSha, headRef, author };
  const closes = closesVerdictOf(body, Number(number), { prRepo: repo, facts: (reads.facts ?? ((text, facts) => hostFacts(run, text, facts)))(body, pullFacts) });
  if (closes.exit === 0) return { kind: "clear" };
  return { kind: closes.exit === 1 ? "refused" : "cannot-ask", why: closes.lines.join("\n") };
}

/**
 * The merge-safety verdict for the pull request: its head against the branch's real tip, its labels, the approvals and the tests-first facts. PURE.
 * @param need what the verdict is asked with
 * @param need.number the pull request's number
 * @param need.repo `repo` is `owner/name`
 * @param need.run the caller's own `gh`
 * @param need.headSha the head's commit
 * @param need.headRef the head's branch
 * @param need.prLabels the pull request's label names, or null
 * @param need.author the pull request's own author
 * @param need.body the pull request's body
 * @param need.reads the branch-tip read, injectable for a test
 * @returns the verdict's code and reasons
 */
function safetyVerdictOf(need: VerdictNeed): SafetyVerdict {
  const { number, repo, run, headSha, headRef, prLabels, author, body, reads } = need;
  const approvals = factOf(approvalFactsOf({ repo, number: Number(number), head: headSha }, run), APPROVALS_UNREAD);
  const testsFirst = lookupTestsFirstFacts({ number: Number(number), head: headSha, author, body }, { run, repo });
  return mergeSafetyVerdict({
    pr: { number: Number(number), state: "open", headRefOid: headSha },
    branchTip: (reads.branchTip ?? ((branch) => tipOf(repo, run, branch)))(headRef),
    prLabels: factOf(prLabels, "this PR's own labels"),
    approvals,
    testsFirst,
  });
}

/**
 * Whether the author the caller already read is no org identity: a string that is not empty and not on `ORG_LOGINS`. Such an author is an outside contributor's, and the org's process never reaches them. PURE.
 * @param knownAuthor the login the caller already read, if any
 * @returns whether the author is no org identity
 */
function isOutsideAuthor(knownAuthor?: string): boolean {
  return typeof knownAuthor === "string" && knownAuthor !== "" && !ORG_LOGINS.includes(knownAuthor);
}

/**
 * The pull request's own author: its `user.login` when that is a string, null otherwise. PURE.
 * @param pull the pull request as GitHub wrote it
 * @returns the login, or null
 */
function authorOf(pull: GhPull): string | null {
  return typeof pull?.user?.login === "string" ? pull.user.login : null;
}

/**
 * Whether the pull request needs no refusal from the org's process: it is not open, or its head is in another repository, or its author is no org identity. PURE.
 * @param pull the pull request as GitHub wrote it
 * @param author the pull request's own author
 * @returns whether it needs no refusal
 */
function doesNeedNoRefusal(pull: GhPull, author: string | null): boolean {
  const headRepository = pull?.head?.repo?.full_name;
  const isSameRepository = typeof headRepository === "string" && headRepository === pull?.base?.repo?.full_name;
  return pull?.state !== "open" || !isSameRepository || author === null || !ORG_LOGINS.includes(author);
}

/**
 * The head the pull request names: its commit's sha and its branch's ref, each empty when the pull request names none. PURE.
 * @param pull the pull request as GitHub wrote it
 * @returns the head's sha and ref
 */
function headOf(pull: GhPull): HeadOf {
  return { sha: String(pull?.head?.sha ?? ""), ref: String(pull?.head?.ref ?? "") };
}

/**
 * The pull request's label names: every label's `name` when the labels are a list of them, null otherwise. PURE.
 * @param pull the pull request as GitHub wrote it
 * @returns the names, or null
 */
function labelNames(pull: GhPull): string[] | null {
  const names = Array.isArray(pull.labels) ? pull.labels.map((label: LabelLike) => label?.name) : null;
  return names !== null && names.every((name: unknown) => typeof name === "string") ? (names as string[]) : null;
}

/**
 * The facts of the comparison, read through `run` for the pull request. The acceptance file is read from the contents API at that commit, not from a checkout.
 * @param run the caller's own `gh`
 * @param body the pull request's body, where its `Closes` lines are
 * @param pull the pull request's number, repository, head and author
 */
function hostFacts(run: RunCommand, body: string, pull: PullFacts): ClosesFacts {
  return {
    resolved: () => lookupClosingIssues(pull.number, pull.repo, run),
    claimed: claimedFactsOf(run, pull),
    acceptance: () => acceptanceFactsOf(run, pull, body),
    consumerFile: (repository, path) => lookup(() => defaultBranchFileTextOf(repository, path, run)),
    recent: () => lookupRecentClosesPrs(run),
  };
}

function claimedFactsOf(run: RunCommand, pull: PullFacts): ClaimedFacts {
  return {
    head: () => ({ branch: pull.headRef, fork: false }),
    rows: (repository) => lookupClaimedRowsOfTrackers(trackerReposFor(repository), (tracker) => lookupOpenClaimedRows(tracker, run)),
  };
}

function acceptanceFactsOf(run: RunCommand, pull: PullFacts, body: string): AcceptanceFacts {
  const added = addedFilesOf(run, pull);
  const source = acceptanceSourceOf({
    body, run: () => 0, diff: added === undefined ? { ok: false, why: "the changed files could not be read" } : { ok: true, files: added, added },
    readFile: (path) => fileAtTextOf(pull.repo, { path, ref: pull.headSha }, run),
    author: pull.author ?? undefined,
  });
  return { text: source.kind === "file" || source.kind === "body" ? source.text : null, named: sourceLine(source) };
}

/**
 * The files the pull request adds, or `undefined` when its diff cannot be read: the body's own block is then resolved, as `resolveAcceptanceSource` does for an absent list.
 * @param run runs the command that asks the code host
 * @param pull the pull request
 */
function addedFilesOf(run: RunCommand, pull: PullFacts): string[] | undefined {
  try {
    return addedFilesTextOf(pull.repo, pull.number, run)
      .split("\n").filter(Boolean);
  } catch {
    return undefined;
  }
}
