// @ts-check
/**
 * The scoped half of a board snapshot: only the items one mutation touches, and the choice between that and the whole board.
 * Nothing here may import `board-snapshot.ts`, not even a constant: that file runs `gh`, and CI's acceptance job has no token for it.
 * What both halves need lives in `board-snapshot/`, and `settle-closed-status.ts` imports nothing, which keeps this file free of `gh`.
 */

import { mkdirSync, writeFileSync } from "node:fs";

import { PROJECT_NUMBER, PROJECT_OWNER } from "../board-snapshot/board-project.ts";
import { SNAPSHOT_DIR } from "../board-snapshot/on-disk/snapshot-directory.ts";
import { persistSnapshot, snapshotStamp } from "../board-snapshot/on-disk/snapshot-file.ts";
import { forgetProjectRefusal, readUnlessProjectUnreadable } from "../board-snapshot/project-refusal.ts";
import { readTouchedItems } from "../board-snapshot/touched-item-reading.ts";
import type { BoardItem } from "../board-snapshot/touched-item-reading.types.ts";
import type { HeldScopedSnapshot, Mutation, ScopedSnapshotDependencies, ScopedSnapshotRecordInput, ScopedWriteDependencies, SnapshotHandle, SnapshotRouteInput, SnapshotTouchedDependencies, TouchedSnapshot } from "./board-snapshot-scope.types.ts";

/**
 * #1275: the SCOPED snapshots this process has taken, by the issue each one covers. Kept apart from
 * `processSnapshot` because a scoped file describes its own items and must never license a mutation of another.
 * #1360: each entry also carries the item's `status` as that read saw it, so a caller deciding whether a move is
 * needed reads the same snapshot the move then reuses.
 * @type {Map<number, { path: string, takenAt: Date, status: string | null }>}
 */
const scopedSnapshots: Map<number, HeldScopedSnapshot> = new Map();

/**
 * #1275: the items `issueNumbers` name, written to `runs/board-snapshots/<stamp>-issue-<n>.json` -- the issue in the
 * name so two moves a millisecond apart never overwrite each other. THROWS if the read or the write fails, exactly as
 * the full snapshot does: the guarantee is #399's, scoped to the write it covers.
 * @param issueNumbers the issues the mutation touches
 * @param deps the reads, writes and clock the snapshot is made with
 * @param deps.request the code host's request, through which the touched items are read
 * @param deps.maxAgeMs how long the snapshot may be reused, in milliseconds
 * @param deps.writeFile the write of the snapshot file
 * @param deps.mkdir the make of the snapshot directory
 * @param deps.now the clock the snapshot's takenAt is read from
 * @returns the path written
 */
export function writeScopedSnapshot(issueNumbers: number[], {
  request,
  maxAgeMs,
  writeFile = (path, data) => writeFileSync(path, data, "utf8"),
  mkdir = (path) => mkdirSync(path, { recursive: true }),
  now = () => new Date(),
}: ScopedWriteDependencies): string {
  return snapshotTouched(issueNumbers, { request, maxAgeMs, writeFile, mkdir, now }).path;
}

/**
 * Writes a scoped snapshot and returns what it read, so a caller that needs an item's Status takes it from the same
 * read the file records.
 * @param issueNumbers the issues the mutation touches
 * @param deps the reads, writes and clock the snapshot is made with
 * @param deps.request the code host's request, through which the touched items are read
 * @param deps.maxAgeMs how long the snapshot may be reused, in milliseconds
 * @param deps.writeFile the write of the snapshot file
 * @param deps.mkdir the make of the snapshot directory
 * @param deps.now the clock the snapshot's takenAt is read from
 */
function snapshotTouched(issueNumbers: number[], { request, maxAgeMs, writeFile, mkdir, now }: SnapshotTouchedDependencies): TouchedSnapshot {
  const { items, notOnBoard } = readUnlessProjectUnreadable(() => readTouchedItems(issueNumbers, { request }),
    `#${issueNumbers.join(", #")}`);
  const takenAt = now();
  const path = `${SNAPSHOT_DIR}/${snapshotStamp(takenAt)}-issue-${issueNumbers.join("-")}.json`;
  persistSnapshot(path, scopedSnapshotRecord({ issueNumbers, maxAgeMs, takenAt, items, notOnBoard }), { writeFile, mkdir });
  return { path, items };
}

function scopedSnapshotRecord({ issueNumbers, maxAgeMs, takenAt, items, notOnBoard }: ScopedSnapshotRecordInput) {
  return {
    takenAt: takenAt.toISOString(),
    takenBefore: takenBeforeText(issueNumbers, maxAgeMs),
    scope: { issues: issueNumbers },
    project: { owner: PROJECT_OWNER, number: PROJECT_NUMBER },
    items,
    notOnBoard,
  };
}

function takenBeforeText(issueNumbers: number[], maxAgeMs: number): string {
  return `the board mutation of #${issueNumbers.join(", #")} -- SCOPED to the item(s) that mutation `
    + "touches, not the whole board (#1275). A later mutation of the same item(s) in this process within "
    + `${maxAgeMs / 1000}s reuses it; a mutation of any other item takes its own`;
}

/**
 * The snapshot a mutation gets. Pure, so the row's own acceptance can hold this decision.
 * A full snapshot this process still holds covers every item (#852's reuse). A mutation that names its
 * items gets just those. One that names none gets the full sweep, as every mutation did before this row.
 * @param deps the mutation's touched issues and whether a full snapshot still holds
 * @param deps.touchedIssues the issues the mutation names, or null when it names none
 * @param deps.fullSnapshotValid whether this process still holds a valid full snapshot
 */
export function snapshotRoute({ touchedIssues: issues, fullSnapshotValid }: SnapshotRouteInput): "reuse-full" | "scoped" | "full" {
  if (fullSnapshotValid) return "reuse-full";
  return issues === null ? "full" : "scoped";
}

/**
 * #1275: THE SCOPED SNAPSHOT, THEN THE MUTATION. Reuses this process's snapshot of EVERY touched issue while each is
 * still valid, and otherwise reads and writes just those items. `stillValid` is the caller's, so the disk re-read and
 * the age bound are the ones #852 applies to the full snapshot -- here per item.
 * @template T
 * @param mutate the mutation to run once the snapshot is written
 * @param issues the issue numbers this mutation touches
 * @param context the reads, writes and clock the snapshot is made with
 * @param context.request the code host's request, through which the touched items are read
 * @param context.log where the lines about the snapshot are said
 * @param context.at the snapshot's timestamp, held against each touched issue
 * @param context.now the clock the snapshot's `takenAt` is read from
 * @param context.maxAgeMs the age bound the snapshot states for reuse
 * @param context.stillValid whether a snapshot this process holds still covers the items
 * @param [context.writeFile] the write of the snapshot file, the default unless given
 * @param [context.mkdir] the make of the snapshot directory, the default unless given
 */
export function withScopedSnapshot<T>(mutate: Mutation<T>, issues: number[], { request, log, at, now, maxAgeMs, stillValid, writeFile, mkdir }: ScopedSnapshotDependencies): T {
  const touched = (touchedIssues(issues) as number[]);
  const held = touched.map((issue) => scopedSnapshots.get(issue));
  if (held.every((snapshot) => stillValid(snapshot))) {
    log(reusedSnapshotLine(held, touched));
    return mutate();
  }
  const path = takeScopedSnapshot(touched, { request, maxAgeMs, at, now, writeFile, mkdir });
  log(writtenSnapshotLine(path, touched));
  return mutate();
}

function writtenSnapshotLine(path: string, touched: number[]): string {
  return `board-snapshot: wrote ${path} before mutating #${touched.join(", #")} -- scoped to the item(s) this `
    + "mutation touches, not the whole board (#1275)";
}

function reusedSnapshotLine(held: (SnapshotHandle | undefined)[], touched: number[]): string {
  const paths = [...new Set(held.map((snapshot) => (snapshot as SnapshotHandle).path))];
  return `board-snapshot: reusing ${paths.join(", ")} for #${touched.join(", #")}, taken before an earlier `
    + "mutation of the same item(s) in this process (#1275)";
}

function takeScopedSnapshot(touched: number[], { request, maxAgeMs, at, now, writeFile = defaultWriteFile, mkdir = defaultMkdir }: Omit<ScopedSnapshotDependencies, "log" | "stillValid">): string {
  const { path, items } = snapshotTouched(touched, { request, maxAgeMs, writeFile, mkdir, now });
  for (const issue of touched) scopedSnapshots.set(issue, { path, takenAt: at, status: statusIn(items, issue) });
  return path;
}

/**
 * #1275: the issues a mutation names in `touches`, or `null` when it names none. Anything else REFUSES: a mutation
 * cannot touch nothing, and a reuse check over no issues is vacuously "every one held" -- a mutation with no
 * snapshot behind it.
 * @param touches the issue number or numbers the mutation names
 */
export function touchedIssues(touches: unknown): number[] | null {
  if (touches === undefined) return null;
  const issues = [touches].flat();
  if (issues.length === 0 || issues.some((issue) => !Number.isSafeInteger(issue))) {
    throw new Error("board-snapshot: `touches` must name the issue(s) this mutation changes, got "
      + `${JSON.stringify(touches)} -- refusing to guess what it touches. Nothing was mutated.`);
  }
  return (issues as number[]);
}

/**
 * @param items the items the snapshot read
 * @param issue the issue number to find
 * @returns the item's Status, or null when it has none
 */
function statusIn(items: BoardItem[], issue: number): string | null {
  return items.find((item) => item.number === issue)?.status ?? null;
}

/**
 * Reads an item's Status ahead of a move and records it, so the move reuses the same read. A failed read THROWS,
 * quoting GraphQL's error, so the caller refuses with that cause instead of the move reading again.
 * @param issue the issue whose Status is read
 * @param deps the reads, writes and clock the snapshot is made with
 * @param deps.request the code host's request, through which the item is read
 * @param deps.log where the lines about the snapshot are said
 * @param deps.at the snapshot's timestamp, held against the issue
 * @param deps.now the clock the snapshot's takenAt is read from
 * @param deps.maxAgeMs the age bound the snapshot states for reuse
 * @param deps.stillValid whether a snapshot this process holds still covers the item
 * @param deps.writeFile the write of the snapshot file
 * @param deps.mkdir the make of the snapshot directory
 * @returns the item's Status, or null when it is not on the board or has none set
 */
export function scopedStatusOf(issue: number, { request, log, at, now, maxAgeMs, stillValid, writeFile, mkdir }: ScopedSnapshotDependencies): string | null {
  const held = scopedSnapshots.get(issue);
  if (held !== undefined && stillValid(held)) return held.status;
  const path = takeScopedSnapshot([issue], { request, maxAgeMs, at, now, writeFile, mkdir });
  log(`board-snapshot: wrote ${path} to read #${issue}'s Status before moving it -- the move reuses it (#1360)`);
  return scopedSnapshots.get(issue)?.status ?? null;
}

/**
 * @param path the file to write
 * @param data the text to write
 */
function defaultWriteFile(path: string, data: string) { writeFileSync(path, data, "utf8"); }

function defaultMkdir(path: string) { mkdirSync(path, { recursive: true }); }

/**
 * Forgets the scoped snapshots and the recorded Project refusal, for tests and for `board-snapshot.ts`'s
 * `forgetProcessSnapshot`. A scoped file one case took must not become another case's silent precondition, nor a
 * refusal one case recorded refuse another's readable board.
 */
export function forgetScopedSnapshots() {
  scopedSnapshots.clear();
  forgetProjectRefusal();
}
