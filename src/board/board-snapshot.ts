// @ts-check
/**
 * Importing this file from a test costs a token the acceptance job cannot meet, so the pure parts live in `board-snapshot-scope.ts`, which must not import constants from here: they would carry this file's token into its closure. The CLI at the bottom takes no flags, because it only ever takes a snapshot and never mutates.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";

import { fetchBoardItems } from "../board-snapshot/board-items-read.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "../board-snapshot/board-project.ts";
import { defaultRun } from "../board-snapshot/default-run.ts";
import { SNAPSHOT_DIR } from "../board-snapshot/on-disk/snapshot-directory.ts";
import { persistSnapshot, snapshotStamp } from "../board-snapshot/on-disk/snapshot-file.ts";
import { readUnlessProjectUnreadable } from "../board-snapshot/project-refusal.ts";
import { fetchReadyIssueNumbers } from "../board-snapshot/ready-rows/ready-issue-numbers.ts";
import type { BoardItem } from "../board-snapshot/touched-item-reading.types.ts";
import type { HeldSnapshotReuse, PathCheck, ProcessSnapshot, ProcessSnapshotState, ScopedMutationPlan, ScopedStatusDependencies, SnapshotDependencies, SnapshotPlan, SnapshotValidity, WriteSnapshotDependencies } from "./board-snapshot.types.ts";
import { forgetScopedSnapshots, scopedStatusOf, snapshotRoute, touchedIssues, withScopedSnapshot } from "./board-snapshot-scope.ts";
import type { Mutation } from "./board-snapshot-scope.types.ts";

/**
 * The snapshot covers the board before the first mutation of this process, and the bound keeps that precise: after five minutes the next mutation takes a fresh sweep, so the record is never more than five minutes older than the change it covers. A sweep per mutation was the largest GraphQL cost in the claim path.
 */
export const SNAPSHOT_MAX_AGE_MS = 5 * 60 * 1000;

/** The snapshot this process has already taken. */
const processState: ProcessSnapshotState = { snapshot: null };

/**
 * Reads issue N's Status through the same request and validity rule as `withBoardSnapshot`'s scoped route, so the move that follows reuses this read. It throws when the read fails, so `settleClosedStatus` refuses with the cause.
 *
 * @param issueNumber the issue whose Status is read
 * @param dependencies the seams, all optional
 * @param dependencies.run runs a `gh` request and returns its output
 * @param dependencies.log writes one log line
 * @param dependencies.exists says whether a path is on disk
 * @param dependencies.writeFile writes the snapshot file
 * @param dependencies.mkdir creates the snapshot directory
 * @param dependencies.now returns the current time
 * @returns the issue's Status name, or null
 */
export function scopedStatus(issueNumber: number, dependencies: ScopedStatusDependencies = {}): string | null {
  const { run = defaultRun, log = (line) => process.stderr.write(`${line}\n`), exists: isOnDisk = existsSync, writeFile, mkdir,
    now = () => new Date() } = dependencies;
  const at = now();
  return scopedStatusOf(issueNumber, { request: run, log, at, now,
    maxAgeMs: SNAPSHOT_MAX_AGE_MS, stillValid: snapshotStillValid(at, isOnDisk), writeFile, mkdir });
}

/**
 * A held snapshot licenses reuse while its file is still on disk and inside the bound. It re-reads the disk rather than trusting a remembered path: `runs/` is gitignored, so `git clean -xdf` removes it too, and trusting the path would move the guarantee from mutation time to sweep time.
 * Shared by `withBoardSnapshot` and `scopedStatus`, so a move can reuse the read `scopedStatus` makes.
 *
 * @param at the time the check is made
 * @param isOnDisk says whether a path is on disk
 */
function snapshotStillValid(at: Date, isOnDisk: PathCheck): SnapshotValidity {
  return (snapshot) => snapshot !== undefined && isOnDisk(snapshot.path)
    && at.getTime() - snapshot.takenAt.getTime() < SNAPSHOT_MAX_AGE_MS;
}

/**
 * Wraps a board-mutating call so it runs only once a real snapshot has been written. Every board mutation goes through this wrapper: `mutate` is never invoked if the snapshot write throws, and a mutation that bypasses it loses that guarantee.
 * A single-select option update that omits an existing option's id drops every item's Status, and a mutation named like a field update can rewrite its siblings, so the snapshot must exist before any such call.
 * A mutation that names the issues it touches snapshots only those items, because a full sweep before each one-item edit exhausted the account's GraphQL budget; the full sweep stays for unscoped calls. A sweep refused because the token cannot read the Project is refused once per process.
 * The one `gh` call the scoped half needs is made here, so `board-snapshot-scope.ts` never names `gh`.
 *
 * @template T
 * @param mutate the actual board-mutating call
 * @param dependencies the seams and options for the snapshot
 * @param dependencies.run runs a `gh` request and returns its output
 * @param dependencies.fetchReady lists the open ready issue numbers
 * @param dependencies.writeFile writes the snapshot file
 * @param dependencies.mkdir creates the snapshot directory
 * @param dependencies.now returns the current time
 * @param dependencies.log writes one log line
 * @param dependencies.exists says whether a path is on disk
 * @param dependencies.excludeIssueNumber the issue whose own Status this call is fixing, or left out; set by that caller and not interpreted here
 * @param dependencies.touches the issue number(s) `mutate` changes, or absent for a full sweep; an empty or non-integer value refuses, since a mutation cannot touch nothing
 * @returns whatever `mutate` returns
 */
export function withBoardSnapshot<T>(mutate: Mutation<T>, dependencies: SnapshotDependencies = {}): T {
  const { log = (line) => process.stdout.write(`${line}\n`), exists: isOnDisk = existsSync, touches, ...snapshotDependencies } = dependencies;
  const issues = touchedIssues(touches);
  const now = snapshotDependencies.now ?? (() => new Date());
  const at = now();
  const stillValid = snapshotStillValid(at, isOnDisk);
  const held = processState.snapshot;
  const route = snapshotRoute({ touchedIssues: issues, fullSnapshotValid: held !== null && stillValid(held) });
  if (route === "reuse-full") return reuseHeldSnapshot(held as ProcessSnapshot, { at, log, mutate });
  if (route === "scoped") return withScopedMutation(mutate, issues as number[], { snapshotDeps: snapshotDependencies, now, at, log, stillValid });
  return withFullSnapshot(mutate, { snapshotDeps: snapshotDependencies, now, at, log });
}

function reuseHeldSnapshot<T>(reused: ProcessSnapshot, { at, log, mutate }: HeldSnapshotReuse<T>): T {
  log(`board-snapshot: reusing ${reused.path}, taken ${describeAge(at, reused.takenAt)} before this `
    + "mutation -- one sweep per process (#852)");
  return mutate();
}

function withScopedMutation<T>(mutate: Mutation<T>, issues: number[], plan: ScopedMutationPlan): T {
  const { run = defaultRun, writeFile, mkdir } = plan.snapshotDeps;
  return withScopedSnapshot(mutate, issues, { request: run, log: plan.log, at: plan.at,
    now: plan.now, maxAgeMs: SNAPSHOT_MAX_AGE_MS, stillValid: plan.stillValid, writeFile, mkdir });
}

function withFullSnapshot<T>(mutate: Mutation<T>, { snapshotDeps, now, at, log }: SnapshotPlan): T {
  const path = readUnlessProjectUnreadable(() => writeBoardSnapshot({ ...snapshotDeps, now }), "the board");
  processState.snapshot = { path, takenAt: at };
  log(`board-snapshot: wrote ${path} before mutating`);
  return mutate();
}

/**
 * Fetches every board item and writes it to `<primary checkout>/runs/board-snapshots/<stamp>.json`, returning the path, which callers print: an unprinted backup is one nobody can find under pressure.
 * It throws, rather than swallowing, if the fetch or the write fails, because a caller who cannot get a real snapshot must not proceed to the mutation it protects.
 * `runs/` is gitignored because a snapshot is a recovery artefact, not history: the tracker itself is the record.
 *
 * @param dependencies the seams, all optional
 * @param dependencies.run runs a `gh` request and returns its output
 * @param dependencies.fetchReady lists the open ready issue numbers
 * @param dependencies.writeFile writes the snapshot file
 * @param dependencies.mkdir creates the snapshot directory
 * @param dependencies.now returns the time the snapshot is taken
 * @param dependencies.excludeIssueNumber the issue whose own Status this call is fixing, kept out of the floor, or left out
 * @returns the path written
 */
export function writeBoardSnapshot(dependencies: WriteSnapshotDependencies = {}): string {
  const { run = defaultRun, fetchReady = fetchReadyIssueNumbers, writeFile = (path, data) => writeFileSync(path, data, "utf8"),
    mkdir = (path) => mkdirSync(path, { recursive: true }), now = () => new Date(), excludeIssueNumber } = dependencies;
  const items = fetchBoardItems({ run, fetchReady, excludeIssueNumber });
  const takenAt = now();
  const path = `${SNAPSHOT_DIR}/${snapshotStamp(takenAt)}.json`;
  persistSnapshot(path, snapshotRecordOf(items, takenAt), { writeFile, mkdir });
  return path;
}

function snapshotRecordOf(items: BoardItem[], takenAt: Date) {
  return {
    takenAt: takenAt.toISOString(),
    takenBefore: "the first board mutation of this process; later mutations within "
      + `${SNAPSHOT_MAX_AGE_MS / 1000}s reuse this snapshot rather than taking their own (#852)`,
    project: { owner: PROJECT_OWNER, number: PROJECT_NUMBER },
    items,
  };
}

/**
 * How long ago, in the words the log line needs. Ages under a second are in milliseconds, because rounding two quick mutations to `0s` reads as no time passed, and the age is the field a reader checks against the change it covers.
 *
 * @param at the current time
 * @param takenAt when the snapshot was taken
 * @returns the age
 */
function describeAge(at: Date, takenAt: Date) {
  const ms = at.getTime() - takenAt.getTime();
  return ms < 1000 ? `${ms}ms` : `${Math.round(ms / 1000)}s`;
}

/**
 * Forgets the process's snapshot. For tests only: module state that survives between cases is how one test's arrangement becomes another's silent precondition.
 */
export function forgetProcessSnapshot() {
  processState.snapshot = null;
  forgetScopedSnapshots();
}
