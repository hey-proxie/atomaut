#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { reasonKind } from "./reason-kind.ts";

const EXIT = { READY: 0, CANNOT_ASK: 2 };

/**
 * The log lives in the git common dir, never `runs/`: `runs/` exists only in the primary checkout, so a worktree that wrote there would lose its verdicts silently.
 */
export function verdictLogPath() {
  return `${gitCommonDir()}/merge-guard-log.jsonl`;
}

/** @returns the `.git` directory shared by the primary checkout and every worktree. */
export function gitCommonDir(): string {
  return execFileSync("git", ["rev-parse", "--git-common-dir"],
    { encoding: "utf8", env: sandboxGitEnv() }).trim();
}

export function agreementLogPath() {
  return `${gitCommonDir()}/merge-guard-agreement-log.jsonl`;
}

/**
 * Appends one verdict. Called on every live guard run against an OPEN PR.
 * @param logPath the log file the verdict is appended to
 * @param prNumber the PR the verdict is about
 * @param verdict the guard's exit code and the reasons it gave
 * @param verdict.code the guard's exit code
 * @param verdict.reasons the reasons the guard gave
 */
export function recordVerdict(logPath: string, prNumber: number, verdict: { code: number; reasons: string[]; }) {
  appendJsonl(logPath, {
    prNumber, at: new Date().toISOString(),
    code: verdict.code,
    reasonKinds: verdict.reasons.map(reasonKind),
  });
}

/**
 * Never a silent no-op: a write failure is the exact defect this mechanism exists to avoid.
 *
 * Exported (#226) so a second log -- `row-claim`'s check/conflict log -- reuses this rather than
 * re-deriving "append one JSON line, fail loud" a second time in this repo.
 * @param path the log file to append to
 * @param entry the object written as one JSON line
 */
export function appendJsonl(path: string, entry: object) {
  try {
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
  } catch (error) {
    throw new Error(`could not write the log at ${path}: ${(error as Error).message}`,
      { cause: error });
  }
}

/**
 * The most recently recorded verdict for a PR, or null if none was ever recorded.
 * @param logPath the log file to read
 * @param prNumber the PR whose verdict is wanted
 */
export function latestVerdictFor(logPath: string, prNumber: number): { prNumber: number; at: string; code: number; reasonKinds: string[]; } | null {
  const text = writtenLogText(logPath);
  if (text === null) return null;
  const entries = text.split("\n").filter(Boolean).map((line) => JSON.parse(line))
    .filter((entry) => entry.prNumber === prNumber);
  return entries.length > 0 ? entries[entries.length - 1] : null;
}

/** The text of the log at `logPath`, or null when none was ever written. THROWS any other read failure. */
function writtenLogText(logPath: string): string | null {
  try {
    return readFileSync(logPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/**
 * `pr.state` -> a real outcome, or null when there isn't one yet. Never `mergeStateStatus`, which is an opinion, not an outcome.
 * @param state the PR's `pr.state`, as GitHub reports it
 */
export function realOutcomeFor(state: string): "ACCEPTED" | "REFUSED" | null {
  if (state === "MERGED") return "ACCEPTED";
  if (state === "CLOSED") return "REFUSED";
  return null;
}

type ReconcileInput = {
  prNumber: number; recordedVerdict: { code: number; reasonKinds: string[]; at: string; } | null;
  realOutcome: "ACCEPTED" | "REFUSED" | null; resolvedAt: string | null;
};

type ReconciliationRecord = {
  prNumber: number; at: string; guardVerdict: "READY" | "REFUSED"; guardReasonKinds: string[];
  realOutcome: "ACCEPTED" | "REFUSED"; agreement: "AGREED" | "DISAGREED";
};

type Unreconciled = { code: number; reason: string; record: null; };

type Reconciliation = Unreconciled | { code: number; reason: null; record: ReconciliationRecord; };

/**
 * THE COMPARISON, PURE. Records AGREEMENT as explicitly as DISAGREEMENT -- an absent line here is
 * indistinguishable from "never compared", which is the trap this row exists to close.
 *
 * `resolvedAt` guards a real trap, found by running this live against an already-merged PR: recomputing
 * the guard's verdict AFTER a PR has resolved almost always reads REFUSED, because `main` has kept moving
 * and the merged head is now "behind" a tip it was never tested against and never needed to be -- that is
 * not a disagreement, it is a stale question asked of a settled outcome. So a verdict recorded AFTER the
 * PR's own resolution timestamp is refused here rather than reconciled: it was never a live, pre-decision
 * check, and treating it as one would flood this log with false DISAGREED entries for every merged PR
 * anyone runs the guard against after the fact.
 * Reconciliation is forward-only: whether a merge needed an update first is not reliably decidable from git after the fact, so no retro-verdict is made.
 * @param input the PR's number, its recorded verdict, its real outcome and when it resolved
 * @param input.prNumber the PR being reconciled
 * @param input.recordedVerdict the last verdict recorded for it, or null
 * @param input.realOutcome how the PR really ended, or null while it is open
 * @param input.resolvedAt when the PR resolved, or null
 */
export function reconcile({ prNumber, recordedVerdict, realOutcome, resolvedAt }: ReconcileInput): Reconciliation {
  if (recordedVerdict === null) return cannotReconcile(`no recorded guard verdict for #${prNumber} — nothing to reconcile against.`);
  if (realOutcome === null) {
    return cannotReconcile(`#${prNumber} has no outcome yet — reconciliation is forward-only and never invents one ` +
      "for a PR that is still OPEN.");
  }
  if (resolvedAt !== null && recordedVerdict.at > resolvedAt) return cannotReconcile(staleVerdictReason(prNumber, recordedVerdict.at, resolvedAt));
  return { code: EXIT.READY, reason: null, record: reconciliationRecord(prNumber, recordedVerdict, realOutcome) };
}

function cannotReconcile(reason: string): Unreconciled {
  return { code: EXIT.CANNOT_ASK, record: null, reason };
}

function staleVerdictReason(prNumber: number, verdictAt: string, resolvedAt: string): string {
  return `the recorded verdict for #${prNumber} (${verdictAt}) was made AFTER it resolved ` +
    `(${resolvedAt}) — that is a stale post-mortem question, not a live pre-decision check, and ` +
    "comparing it would read as a disagreement for a reason that has nothing to do with the merge.";
}

function reconciliationRecord(prNumber: number, recordedVerdict: NonNullable<ReconcileInput["recordedVerdict"]>, realOutcome: "ACCEPTED" | "REFUSED"): ReconciliationRecord {
  const guardVerdict = recordedVerdict.code === EXIT.READY ? "READY" : "REFUSED";
  const platformAccepted = realOutcome === "ACCEPTED";
  const agreement = (guardVerdict === "READY") === platformAccepted ? "AGREED" : "DISAGREED";
  return {
    prNumber, at: new Date().toISOString(), guardVerdict,
    guardReasonKinds: recordedVerdict.reasonKinds, realOutcome, agreement,
  };
}
