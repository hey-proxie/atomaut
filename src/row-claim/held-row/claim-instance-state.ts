/**
 * Reads which row and which lane instance this session holds, and whether its lane is persistent or spare, for the claim that asks.
 */
import { renameSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

import { thrownFields } from "../../lib/thrown.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { SESSION_PREFIX } from "../../project/project-vocabulary.ts";
import { isPersistentRole } from "../../ticket-mode/seat-prompt/context-window.ts";
import { ledgerPathFrom } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import { readSpareRegistry } from "../../wake/fyi-delivery-and-limits.ts";
import { isSpareRole } from "../../wake/merge-queue-wait/spare-instances.ts";
import { activeDrain } from "../../wake/release-line-and-seats/drain-and-cycle-count.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { recordClaimRefusal } from "../claim-refusal-and-check-logs.ts";
import { trackerFor } from "../command/claim-status-report/tracker-lookup.ts";
import type { ClaimIdentity, TrackerDeclaration } from "../index.types.ts";
import type { ClaimNames, ClaimSessionInputs, ClaimWorktreeInputs, InstanceHold, TrackerClaimInputs } from "./claim-instance-state.types.ts";
import { lookupOtherHeldIssues } from "./own-pr-health-rule/held-row-facts.ts";

/**
 * The roles the drain holds back at the moment of this claim, the same `activeDrain` the router reads, so the offer and the refusal cannot disagree. It is read at the CLI and not inside the library functions, so a caller handing `claimRow` a session gets the claim's other rules and not a fact about this host's ledger.
 * It fails open and says so: a claim guard that stops every claim when a file is unreadable gets bypassed and then never consulted, and a lifted drain costs one avoidable claim while a stuck one strands the row.
 * @returns the roles held back, `[]` when none or when the drain cannot be read
 */
export function drainedNow(): string[] {
  try {
    return activeDrain({ cycles: sparePathsFrom(ledgerPathFrom([])).cycles });
  } catch (error) {
    process.stderr.write(`row-claim: could not read the drain (${String(thrownFields(error).message ?? error)
      .split("\n", 1)[0]}) -- claiming as though it were lifted (#2324).\n`);
    return [];
  }
}

/**
 * Whether the asking session is a persistent seat, read at the CLI as `drainedNow` is. It fails open and says so, like the drain: a claim guard that stops every claim when the roster is unreadable gets bypassed and then never consulted.
 * @param mySession the session asking
 * @returns whether the session is a persistent seat
 */
export function isPersistentNow(mySession: string): boolean {
  try {
    return isPersistentRole(mySession);
  } catch (error) {
    process.stderr.write(`row-claim: could not read the roster's persistent seats (${String(thrownFields(error).message ?? error)
      .split("\n", 1)[0]}) -- claiming as though ${mySession} were not one (#3415).\n`);
    return false;
  }
}

/**
 * What the asking session's instance holds or has held, read at the CLI as `drainedNow` is, so the rule takes a fact and not a host's files. Only a spare is asked about, since the mark is the roster's and a standing engineer is never refused.
 * The rows are the registry beside the wake ledger, which outlives a row's session label, plus the open rows labelled with the session now. It fails open and says so: a claim guard that stops every claim when a file or the API is unreadable gets bypassed and then never consulted.
 * @param mySession the session asking
 * @param issueNumber the row being claimed
 * @returns what the instance holds: whether it is a spare, and its rows
 */
export function instanceNow(mySession: string, issueNumber: number): InstanceHold {
  try {
    if (!isSpareRole(mySession)) return { spare: false, rows: [] };
    return { spare: true, rows: spareRows(mySession, issueNumber) };
  } catch (error) {
    process.stderr.write(`row-claim: could not read the instance's rows (${String(thrownFields(error).message ?? error)
      .split("\n", 1)[0]}) -- claiming as though it held none (#2407).\n`);
    return { spare: false, rows: [] };
  }
}

function spareRows(mySession: string, issueNumber: number): number[] {
  const registry = readSpareRegistry(sparePathsFrom(ledgerPathFrom([])).registry);
  const labelled = lookupOtherHeldIssues(mySession, issueNumber);
  if (labelled === null) {
    process.stderr.write(`row-claim: could not read the rows ${mySession} holds -- using only the registry (#2407).\n`);
  }
  return [...(registry[mySession]?.rows ?? []), ...(labelled ?? [])];
}

/**
 * A spare's claim is recorded in the registry when it is made, not when a tick next looks: a row claimed and released before a tick would otherwise leave no trace. Resuming a row records nothing new.
 * It fails open and says so, like `instanceNow`: the claim has landed by now, and a guard that un-claims over a state file gets bypassed. The write is a rename, so the tick never reads half of one.
 * The teardown rewrites the whole file from what it read at the start of its pass, so a claim recorded inside that pass is lost to it; the labels cover a row still held.
 * @param mySession the session that claimed the row
 * @param issueNumber the row
 */
export function recordHeldRow(mySession: string, issueNumber: number): void {
  try {
    if (!isSpareRole(mySession)) return;
    addToSpareRegistry(mySession, issueNumber);
  } catch (error) {
    process.stderr.write(`row-claim: could not record #${issueNumber} as a row ${mySession} holds (${String(thrownFields(error).message ?? error)
      .split("\n", 1)[0]}) -- the claim stands, but a release before the next tick will not count it (#4387).\n`);
  }
}

function addToSpareRegistry(mySession: string, issueNumber: number) {
  const path = sparePathsFrom(ledgerPathFrom([])).registry;
  const registry = readSpareRegistry(path);
  const before = registry[mySession] ?? { spawnedAt: Date.now(), rows: [] };
  registry[mySession] = { ...before, rows: [...new Set([...(before.rows ?? []), issueNumber])] };
  const staged = `${path}.${process.pid}.tmp`;
  writeFileSync(staged, `${JSON.stringify(registry)}\n`);
  renameSync(staged, path);
}

/**
 * Pure: is a claim in tracker `key` named the way decision 2 says? `null` for the empty key, and otherwise the first thing wrong, in the order a person fixes them.
 * A keyed tracker's claim, dispatch and decline write that tracker's repository and board, and `conflict` logs under its key, so no mode is refused for being in a second tracker; without that threading a `null` here would claim the first tracker's same-numbered issue.
 * Only the one colliding session shape is refused, `worker-<n>` for a row that is not the first tracker's: a standing seat is named by its seat and claims whatever row it is handed, so the row's number is never the only thing telling two trackers' workers apart.
 * @param given the claim's inputs
 * @param given.key the tracker key the command named
 * @param given.number the row
 * @param given.session the session named, when one is
 * @param given.worktree the worktree named, when one is
 * @param declaration the project's declaration
 * @param declaration.tracker the trackers the project declares
 * @returns the first thing wrong, or `null`
 */
export function trackerClaimRefusal({ key, number, session, worktree }: TrackerClaimInputs, declaration: TrackerDeclaration = homeProjectDeclaration()): string | null {
  if (key === "") return null;
  const found = trackerFor(key, declaration);
  if (!found.ok) return found.reason;
  return worktreeNameRefusal({ key, number, worktree }) ?? sessionNameRefusal({ key, number, session });
}

function worktreeNameRefusal({ key, number, worktree }: ClaimWorktreeInputs): string | null {
  const names = claimNames({ key, number });
  if (worktree === undefined || basename(worktree.replace(/\/+$/, "")) === names.worktree) return null;
  return `a claim in tracker \`${key}\` names its worktree \`${names.worktree}\`, not \`${worktree}\`: \`wt-${number}\` is the FIRST tracker's row ${number}'s directory, `
    + "and two trackers both have a row of that number (ADR 0040, decision 2)";
}

function sessionNameRefusal({ key, number, session }: ClaimSessionInputs): string | null {
  if (session !== claimNames({ key: "", number }).session) return null;
  return `\`${session}\` is the name of the session that holds the FIRST tracker's row ${number}; a worker on tracker \`${key}\`'s row ${number} is `
    + `\`${claimNames({ key, number }).session}\` (ADR 0040, decision 2), or its \`${SESSION_PREFIX}\` label would name two rows`;
}

/**
 * The worktree directory name and the spawned session name for row `number` of the tracker `key` (decision 2's grammar):
 * `wt-<n>` and `worker-<n>` for the empty key, byte for byte what the tool has always used, and `wt-<key>-<n>` and `worker-<key>-<n>` otherwise.
 * @returns
 */
export function claimNames({ key, number }: ClaimIdentity): ClaimNames {
  const qualified = key === "" ? "" : `${key}-`;
  return { worktree: `wt-${qualified}${number}`, session: `worker-${qualified}${number}` };
}

/**
 * The `NOT CLAIMED:` line of a refused claim or decline, the same line in the failure ledger, and exit 1.
 * @param refusal the reason the claim was refused
 */
export function refuseClaim(refusal: string): void {
  process.stdout.write(`NOT CLAIMED: ${refusal}\n`);
  recordClaimRefusal(refusal);
  process.exitCode = 1;
}
