/**
 * Split out of `src/ticket-mode/pool-checks.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: CheckAnswer, askUpdate, fixOwnersOf, mainSays, wroteFlakes. The reasoning each declaration carries moved with it.
 */
// @ts-check

import type { FailingCheck, UpdateBranchResult } from "../plugins/contracts/code-host.ts";
import type { Flake } from "./flakes.ts";
import { type Entry } from "./queue/queue-entries-and-outcomes.ts";
import { type CheckHead } from "./board-view/view-types-and-filters.ts";
import { type ForeignRedsRead } from "./pool-foreign-checks.ts";
import { log, messageOf } from "./pool-state.ts";
import { type PoolContext } from "./pool-context.ts";
import type { FixOwner, FixReads } from "./main-red/fix-owners.ts";
import { repositoryOfPull } from "./main-red/fix-request.ts";
import { type CheckStep } from "./pr-state-machine.ts";

/** What a pass over a run's red checks found: the feedback a round answers, or null, and the heads the checks were answered at. */
export type CheckAnswer = Readonly<{
  /** The failing checks and their log lines for the round that answers them, or null when no check needs a worker. */
  feedback: string | null;
  /** Everything the board has answered, for the pull requests still open, with this pass's answers added: the whole record, as the entry should hold it. */
  heads: Readonly<Record<string, CheckHead>>;
  /** The same without the answers that are a round: what is recorded when no round is queued, so a rerun already made is not made again. */
  withoutRound: Readonly<Record<string, CheckHead>>;
  /** Whether every round this pass starts answers only checks that count toward no cap (A11-343): the ticket's Decisions call them unrelated, or a rerun already found them red again. False when no round starts. */
  uncounted: boolean;
}>;

/** The board's fixes for the held checks no ticket owns (A11-428), by check, from one read of its fix tickets, `applied` being the fixes the pull request has taken. None when the board files none, or the pull request's repository is not one of github.com's. PURE. */
export function fixOwnersOf(reads: FixReads | undefined, url: string, unowned: readonly string[], applied: readonly string[]): Record<string, FixOwner> {
  const repository = repositoryOfPull(url);
  if (reads === undefined || repository === null) return {};
  return Object.fromEntries(unowned.flatMap((name) => {
    // A fix that merged and that this pull request has not taken yet is still its owner: the pull request is brought up to date with main for it, and only red again after that is a new fix asked for.
    const merged = reads.lastMerged(repository, name);
    const fix = reads.ownerOf(repository, name) ?? (merged !== null && !applied.includes(merged) ? { ticket: merged } : null);
    return fix === null ? [] : [[name, fix]];
  }));
}

/** Writes the flakes of a rerun that came out green (A11-300). False when the flake log cannot be written: the record is not marked passed, and the next watch writes it again (an unreadable log is mended by hand, never written over). */
export function wroteFlakes(ctx: PoolContext, entry: Entry, url: string, step: Extract<CheckStep, { do: "record-pass" }>): boolean {
  const at = ctx.now();
  try {
    ctx.flakes.record(step.flakes.map((candidate): Flake => ({ ...candidate, head: step.record.head, pull: url, at })));
  } catch (err) {
    log(`${entry.ticket.key}: the flakes of ${url} could not be recorded: ${messageOf(err)}`);
    return false;
  }
  log(`${entry.ticket.key}: ${step.record.note}`);
  return true;
}

/** The update of a branch, as the code host answers it, or a refusal when the host throws, which the contract says it does not. */
export async function askUpdate(ctx: PoolContext, url: string, head: string): Promise<UpdateBranchResult> {
  try {
    return await ctx.codeHost.updateBranch!(url, head);
  } catch (err) {
    return { kind: "refused", reason: messageOf(err) };
  }
}

/**
 * What main says of the checks a held pull request has red: `failing` when any still fails on it, or on another run's pull request; `unsaid` when the host cannot say which checks pass, which is no evidence that any does;
 * `unsettled` when any is neither failing nor passing there and may still conclude (it is running, or main could not be read); `absent` when main was read and reports no run of one, so the pull request no longer waits on main for it;
 * and `passing` only when every one is reported passing. PURE.
 */
export function mainSays(checks: readonly FailingCheck[], reds: ForeignRedsRead): "failing" | "unsaid" | "unsettled" | "absent" | "passing" {
  const { mainPassing, mainPending } = reds;
  if (checks.some(({ name }) => reds.names.has(name))) return "failing";
  if (mainPassing === null) return "unsaid";
  const notPassing = checks.filter(({ name }) => !mainPassing.has(name));
  if (notPassing.length === 0) return "passing";
  return reds.mainBranch === null || mainPending === null || notPassing.some(({ name }) => mainPending.has(name)) ? "unsettled" : "absent";
}
