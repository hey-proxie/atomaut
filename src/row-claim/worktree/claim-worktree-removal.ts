/**
 * Removes the worktree a claim made, or keeps it for a later decline, and records that a predecessor session is gone.
 */
import { existsSync } from "node:fs";
import { dirname } from "node:path";

import { readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../claims/write-json-object.ts";
import { primaryWorktreeOf } from "../../lib/git/worktree-git.ts";
import { unverifiedRecords } from "../../lib/git/worktree-records.ts";
import { ledgerPathFrom } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import { claimRefusal, DETACHED_TREE, recordRemoval } from "../../worktree/worktree-removal.ts";
import { CALLER, defaultRun, PREDECESSOR_GONE_FILE } from "../claim-runners-and-vocabulary.ts";
import type { DeclineRefusal, DeclineWorktreeInputs, KeepWorktreeInputs, LoggedRemovalInputs, PredecessorGoneOptions, Removal, RemovalCheckInputs, RemovalLine, RemovalOptions } from "./claim-worktree-removal.types.ts";
import { worktreeStatus } from "./worktree-git-readings/tree-cleanliness.ts";

/**
 * Takes the worktree off first, before any label is touched: a dirty one refuses the whole decline, so the claim record stays intact until an operator has dealt with the uncommitted work.
 * A keep-worktree decline is not by itself proof the predecessor is gone, so only an explicit predecessor-gone assertion writes the record.
 * @param given the decline's inputs
 * @param given.recorded the branch and worktree the claim recorded, and whether it named no git object
 * @param given.keepWorktree whether the recorded worktree stays
 * @param given.predecessorGone whether the caller asserts the predecessor is gone
 * @param given.mySession the session releasing the row
 * @param given.run the function that runs commands
 * @param given.landed the writes made so far, appended as they succeed
 * @param given.recordGone records the predecessor as gone
 * @param given.removeWorktree removes the recorded worktree
 */
export function removeOrKeepWorktree({ recorded, keepWorktree, predecessorGone, mySession, run, landed, recordGone, removeWorktree }: DeclineWorktreeInputs): DeclineRefusal | null {
  if (!recorded.worktree) return null;
  if (keepWorktree) {
    keepRecordedWorktree(recorded.worktree, { landed, predecessorGone, recordGone, mySession });
    return null;
  }
  const removal = removeWorktree(recorded.worktree, { run, session: mySession, branch: recorded.branch ?? undefined });
  if (!removal.removed) return { declined: false, reason: removal.reason };
  landed.push(`removed the recorded worktree ${recorded.worktree}`);
  return null;
}

function keepRecordedWorktree(worktree: string, { landed, predecessorGone, recordGone, mySession }: KeepWorktreeInputs) {
  landed.push(`KEPT the recorded worktree ${worktree} (#2470: it holds the released instance's work)`);
  if (predecessorGone) recordGone(mySession);
}

/**
 * Records that this session's predecessor is gone, and only on an explicit predecessor-gone assertion: a keep-worktree decline alone is not proof the process has stopped.
 * This file does not re-verify liveness; it remembers that a caller who knows, such as the stall release that passes the flag only when its workspace is closed or already absent, has attested it.
 * @param mySession the session whose predecessor is gone
 * @param deps the record's inputs
 * @param deps.ledgerPath the wake ledger the record sits beside
 */
export function recordPredecessorGone(mySession: string, { ledgerPath = ledgerPathFrom(process.argv) }: PredecessorGoneOptions = {}) {
  const path = predecessorGonePath(ledgerPath);
  const all = readJsonObject(path);
  all[mySession] = { at: Date.now() };
  writeJsonObject(path, all);
}

/** @param ledgerPath the wake ledger file, whose directory holds the attestations */
export function predecessorGonePath(ledgerPath: string): string {
  return `${dirname(ledgerPath)}/${PREDECESSOR_GONE_FILE}`;
}

/**
 * Removes `worktreePath` with `git worktree remove`, refusing on a dirty tree by name and never with `--force`: a dirty worktree is exactly the state this function exists to protect.
 * Clean means what git tracks: `runs/` is gitignored, so a worktree holding the only copies of board snapshots reads clean, and the removal refuses unless every such file is in the primary checkout with a matching sha256.
 * The row the tree names is checked for a session label that is not the declining one, which the owner file cannot show, and a `removing` line precedes the delete.
 * @param worktreePath the worktree to remove
 * @param deps the reads and writes it makes, all optional
 * @param deps.run the function that runs commands
 * @param deps.hash the file hash, injectable so a test can supply one
 * @param deps.session the session that declined the row, already proved to hold its claim
 * @param deps.branch the branch the worktree holds, when known
 * @param deps.claim the claim check
 * @param deps.record the removal log writer
 */
export function removeClaimedWorktree(worktreePath: string, { run = defaultRun, hash, session, branch, claim = claimRefusal,
  record = recordRemoval }: RemovalOptions = {}): Removal {
  if (!existsSync(worktreePath)) return { removed: true };
  const refusal = removalRefusal(worktreePath, { run, hash, session, branch: branch ?? null, claim });
  if (refusal !== null) return refusal;
  return loggedRemoval(worktreePath, { run, session, branch: branch ?? null, record });
}

function removalRefusal(worktreePath: string, { run, hash, session, branch, claim }: RemovalCheckInputs): Removal | null {
  const status = worktreeStatus(worktreePath, { run });
  if (!status.clean) return dirtyRefusal(worktreePath, status.files);
  const held = unverifiedRecords(worktreePath, primaryWorktreeOf(worktreePath, { run }), { hash });
  if (held.refused) return { removed: false, reason: held.reason };
  const claimed = claim({ path: worktreePath, branch }, { except: session });
  if (claimed.refused) return { removed: false, reason: claimed.reason };
  return null;
}

function dirtyRefusal(worktreePath: string, files: string[]): Removal {
  return { removed: false,
    reason: `${worktreePath} has uncommitted change(s) -- refusing to remove it: ${files.join(", ")}`,
    files };
}

function loggedRemoval(worktreePath: string, { run, session = "an unnamed session", branch, record }: LoggedRemovalInputs): Removal {
  const line = { path: worktreePath, branch: branch ?? DETACHED_TREE, caller: CALLER, reason: `decline by ${session}` };
  const unlogged = unloggedRefusal(line, record);
  return unlogged ?? gitRemoval(line, run, record);
}

function unloggedRefusal(line: RemovalLine, record: typeof recordRemoval): Removal | null {
  try {
    record({ ...line, event: "removing" });
    return null;
  } catch (error) {
    return { removed: false, reason: `the removal log could not be written, so ${line.path} was not removed (#2782): ${(error as Error).message}` };
  }
}

function gitRemoval(line: RemovalLine, run: typeof defaultRun, record: typeof recordRemoval): Removal {
  try {
    removeAndLog(line, run, record);
    return { removed: true };
  } catch (error) {
    record({ ...line, event: "failed", detail: (error as Error).message });
    return { removed: false,
      reason: `git worktree remove failed -- ${(error as Error).message}` };
  }
}

function removeAndLog(line: RemovalLine, run: typeof defaultRun, record: typeof recordRemoval) {
  run("git", ["worktree", "remove", line.path]);
  record({ ...line, event: "removed" });
}
