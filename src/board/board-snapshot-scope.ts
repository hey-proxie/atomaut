// @ts-check
/**
 * Nothing here may import `board-snapshot.ts`, not even a constant: that file runs `gh`, and CI's acceptance job has no token for it.
 * The constants both halves need live here, and `board-snapshot.ts` re-exports them.
 * `settle-closed-status.ts` imports nothing, which keeps this file free of `gh`.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { refusalCause, PROJECT_UNREADABLE } from "../settle-closed-status.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";
import { PROJECT_OWNER, PROJECT_NUMBER, readTouchedItems } from "../board-snapshot/touched-item-reading.ts";
import type { BoardItem } from "../board-snapshot/touched-item-reading.types.ts";
import type { GitFs, HeldScopedSnapshot, LaunchCheckOptions, LaunchCheckTarget, LaunchDecision, LaunchDecisionOptions, LaunchGateOptions, Mutation, ReadAction, ScopedSnapshotDependencies, ScopedSnapshotRecordInput, ScopedWriteDependencies, SnapshotHandle, SnapshotRouteInput, SnapshotTouchedDependencies, SnapshotWriters, TouchedSnapshot } from "./board-snapshot-scope.types.ts";
export { PROJECT_OWNER, PROJECT_NUMBER, readTouchedItems } from "../board-snapshot/touched-item-reading.ts";
export type { BoardItem, GhRequest } from "../board-snapshot/touched-item-reading.types.ts";
export type { GraphqlError } from "../board-snapshot/graphql-error-reading.types.ts";
export { graphqlErrorFromFailedRun, describeGraphqlErrors, graphqlErrors } from "../board-snapshot/graphql-error-reading.ts";

/**
 * #1352: the filesystem reads `commonGitDirectoryOf` and `primaryLaunchRefusal` make, injectable so a test drives them with the shapes git writes. No spawn: git's worktree files are plain text, and reading them keeps this module free of every command, not only `gh`.
 */
const LIVE_FS: GitFs = {
  exists: existsSync,
  isDirectory: (path) => lstatSync(path).isDirectory(),
  read: (path) => readFileSync(path, "utf8"),
};

/**
 * Snapshots go in the common checkout's directory, not each worktree's, so removing a worktree takes none of them; a plain clone, such as CI's, uses its own root.
 * With no `.git` found, the checkout root itself.
 * @param root the checkout's directory
 * @param fs the filesystem reads, live unless a test passes its own
 */
export function snapshotDirectoryFor(root: string, fs: GitFs = LIVE_FS): string {
  const common = commonGitDirectoryOf(root, fs);
  return join(common === null ? root : dirname(common), "runs", "board-snapshots");
}

/**
 * The common git directory, read from the `.git` directory or from a linked worktree's `gitdir` file, so no command runs.
 * It is the same answer from every worktree of one repository, as `git rev-parse --git-common-dir` gives.
 * @param root the checkout's directory
 * @param fs the filesystem reads, live unless a test passes its own
 */
export function commonGitDirectoryOf(root: string, fs: GitFs = LIVE_FS): string | null {
  const dotGit = join(root, ".git");
  if (!fs.exists(dotGit)) return null;
  if (fs.isDirectory(dotGit)) return dotGit;
  const match = /^gitdir:\s*(.+)$/m.exec(fs.read(dotGit));
  if (!match) return null;
  const gitDirectory = resolve(root, match[1].trim());
  const commondir = join(gitDirectory, "commondir");
  return fs.exists(commondir) ? resolve(gitDirectory, fs.read(commondir).trim()) : gitDirectory;
}

/** Resolved once, from the PROJECT's checkout (`HOME_CHECKOUT`) -- never from the directory a caller happened to launch in. */
export const SNAPSHOT_DIR = snapshotDirectoryFor(HOME_CHECKOUT);

/** #1352: the local git config key `pnpm run primary:mark` sets on the fleet-driving checkout. */
export const PRIMARY_MARK_KEY = "a11y.primaryCheckout";

/**
 * #1352: A POLICY SCRIPT REFUSES WHEN LAUNCHED OUTSIDE A LINKED WORKTREE -- ceo's ruling, detection (i). The launch
 * directory's checkout has a `.git` DIRECTORY: the primary checkout, or a plain clone. Both are shared or not a
 * session's own, and the 2026-09-11 rule says policy scripts run from a worktree; three sessions had been told it and
 * the primary still held 77 snapshots. When the checkout also carries the `a11y.primaryCheckout` mark, the refusal
 * says so as a second reason, so the mark's ABSENCE (this host's primary is unmarked) never weakens it.
 * @param command the entry point's name, for the message
 * @param [deps]
 * @param deps.cwd the string
 * @param deps.fs the GitFs
 * @returns the refusal, or null to go ahead
 */
export function primaryLaunchRefusal(command: string, { cwd = process.cwd(), fs = LIVE_FS }: LaunchCheckOptions = {}): string | null {
  return launchCheckRefusal(command, { cwd, fs });
}

/** #1352: the printed override, named the way this repository names every other one (`A11Y_*_REASON`). */
export const POLICY_LAUNCH_REASON_ENV = "A11Y_POLICY_LAUNCH_REASON";

/**
 * One call, so an entry point pays one branch for it, since row-claim's `main` sits at the complexity limit.
 * @param command the entry point's name, for the message
 * @param given the object of options, all of them optional
 * @param given.write the function that writes the override notice or the refusal
 * @param given.cwd the directory the launch is from
 * @param given.fs the filesystem reads
 * @param given.env the environment the override reason is read from
 * @returns true when the launch was refused and the caller must exit
 */
export function launchGate(command: string, { write = (text) => { process.stderr.write(text); }, ...dependencies }: LaunchGateOptions = {}): boolean {
  const { refusal, notice } = primaryLaunchDecision(command, dependencies);
  if (notice) write(`${notice}\n`);
  if (refusal) write(`${refusal}\n`);
  return refusal !== null;
}

/**
 * #1352: THE REFUSAL OR ITS PRINTED OVERRIDE. A non-empty `A11Y_POLICY_LAUNCH_REASON` lets a launch outside a linked
 * worktree proceed. The reason is PRINTED rather than merely allowed, so a deliberate exception shows in the log.
 * @param command the entry point's name, for the message
 * @param deps the launch's directory and the filesystem reads
 * @param deps.cwd the directory the launch is from
 * @param deps.fs the filesystem reads, live unless a test passes its own
 * @param deps.env the environment the override reason is read from
 */
export function primaryLaunchDecision(command: string, { cwd = process.cwd(), fs = LIVE_FS, env: environment = process.env }: LaunchDecisionOptions = {}): LaunchDecision {
  const refusal = launchCheckRefusal(command, { cwd, fs });
  const reason = (environment[POLICY_LAUNCH_REASON_ENV] ?? "").trim();
  if (refusal === null || reason === "") return { refusal, notice: null };
  return { refusal: null, notice: `${command}: launched outside a linked worktree, proceeding anyway -- `
    + `${POLICY_LAUNCH_REASON_ENV}="${reason}"` };
}

/**
 * The refusal itself, before any override is considered.
 * @param command the entry point's name, for the message
 * @param deps the launch's directory and the filesystem reads
 * @param deps.cwd the directory the launch is from
 * @param deps.fs the filesystem reads, live unless a test passes its own
 */
function launchCheckRefusal(command: string, { cwd, fs }: LaunchCheckTarget): string | null {
  const top = launchCheckoutOf(cwd, fs);
  if (top === null) return null;
  const dotGit = join(top, ".git");
  if (!fs.isDirectory(dotGit)) return null;
  const config = join(dotGit, "config");
  const markClause = fs.exists(config) && isPrimaryMarkSet(fs.read(config))
    ? `, and it carries ${PRIMARY_MARK_KEY}=true, the fleet-driving primary checkout` : "";
  return refusedLaunchText(command, top, markClause);
}

function refusedLaunchText(command: string, top: string, markClause: string): string {
  return `${command}: REFUSED -- launched from ${top}, which is not a linked worktree: its .git is a directory`
    + markClause
    + ". Policy scripts run from your own worktree, never the primary checkout or a plain clone (the 2026-09-11 "
    + "rule, #1352): what they write -- a board snapshot, an Acceptance run -- would land in a tree other sessions "
    + "share. Nothing was read or written. Run it from a worktree (`git worktree list` names them).";
}

/**
 * Pure: whether git config text sets `a11y.primaryCheckout` true -- section and key case-insensitive, as git reads them.
 * @param configText the text of a git config file
 */
function isPrimaryMarkSet(configText: string): boolean {
  let isInA11y = false;
  for (const line of configText.split("\n")) {
    const section = sectionNameOf(line);
    if (section !== null) {
      isInA11y = section.toLowerCase() === "a11y";
    } else if (isInA11y && /^\s*primarycheckout\s*=\s*true\s*$/i.test(line)) {
      return true;
    }
  }
  return false;
}

function sectionNameOf(line: string): string | null {
  const section = /^\s*\[\s*([^\]\s]+)\s*\]\s*$/.exec(line);
  return section === null ? null : section[1];
}

/**
 * The nearest directory at or above `cwd` holding a `.git`, or null outside any checkout.
 * @param cwd the directory the search starts from
 * @param fs the filesystem reads, live unless a test passes its own
 */
export function launchCheckoutOf(cwd: string, fs: GitFs = LIVE_FS): string | null {
  for (let directory = resolve(cwd); ; directory = dirname(directory)) {
    if (fs.exists(join(directory, ".git"))) return directory;
    if (dirname(directory) === directory) return null;
  }
}

/**
 * #1275: the SCOPED snapshots this process has taken, by the issue each one covers. Kept apart from
 * `processSnapshot` because a scoped file describes its own items and must never license a mutation of another.
 * #1360: each entry also carries the item's `status` as that read saw it, so a caller deciding whether a move is
 * needed reads the same snapshot the move then reuses.
 * @type {Map<number, { path: string, takenAt: Date, status: string | null }>}
 */
const scopedSnapshots: Map<number, HeldScopedSnapshot> = new Map();

/**
 * #1425: THE ONE READ FAILURE THAT ANSWERS EVERY LATER READ IN THIS PROCESS, or `null`. A read refused because the
 * token cannot read the Project (#546) is a fact about the token and the Project, not about the item or page asked
 * for, so asking again for the next item spends a request to learn the same thing. Measured on main before this: 7
 * rows settled against an unreadable Project made 7 requests on the scoped route, and 7 full-route mutations made 7.
 * ONLY THAT REFUSAL IS RECORDED. Any other failure, a transient exit or a bad answer about one item, is read again,
 * because it says nothing about the next read. Both routes share it: `board-snapshot.ts` reads through
 * `readUnlessProjectUnreadable` too.
 * @type {Error | null}
 */
let projectUnreadable: Error | null = null;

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
 * Runs `read` unless this process was already refused the Project, quoting the first refusal so `refusalCause` still
 * classifies it. The classification is imported, never copied, so it cannot drift.
 * @template T
 * @param read the read to run when the Project is not known to be unreadable
 * @param subject what the read was for, in the refusal's words
 */
export function readUnlessProjectUnreadable<T>(read: ReadAction<T>, subject: string): T {
  if (projectUnreadable !== null) {
    throw new Error(`board-snapshot: not reading Project ${PROJECT_NUMBER} again for ${subject} -- an earlier read in `
      + "this process was refused because this token cannot read the Project, so no request was made (#1425). "
      + `The earlier refusal: ${projectUnreadable.message}`, { cause: projectUnreadable });
  }
  return readRecordingProjectRefusal(read);
}

function readRecordingProjectRefusal<T>(read: ReadAction<T>): T {
  try {
    return read();
  } catch (error) {
    if (refusalCause((error as Error).message) === PROJECT_UNREADABLE) {
      // eslint-disable-next-line unicorn/no-top-level-assignment-in-function -- the refusal is remembered for the whole process on purpose (#1425), so later reads in it are not repeated
      projectUnreadable = (error as Error);
    }
    throw error;
  }
}

/**
 * Writes a snapshot, or THROWS the refusal every caller relies on: no snapshot on disk, no mutation (#399).
 * @param path the snapshot file's path
 * @param snapshot the snapshot to write
 * @param io the filesystem writes this makes
 * @param io.writeFile the write of the snapshot file
 * @param io.mkdir the make of the snapshot directory
 */
export function persistSnapshot(path: string, snapshot: object, { writeFile, mkdir }: SnapshotWriters) {
  try {
    mkdir(SNAPSHOT_DIR);
    writeFile(path, JSON.stringify(snapshot, null, 2));
  } catch (error) {
    throw new Error(`board-snapshot: could not write the snapshot to ${path} -- refusing to proceed with `
      + `an unsnapshotted board mutation. ${(error as Error).message}`, { cause: error });
  }
}

/**
 * A filesystem-safe stamp for a snapshot filename, derived from a real timestamp so two snapshots taken
 * seconds apart never collide and a reader can sort them by name.
 * @param date the instant to stamp
 */
export function snapshotStamp(date: Date): string {
  return date.toISOString().replaceAll(/[:.]/g, "-");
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
  // eslint-disable-next-line unicorn/no-top-level-assignment-in-function -- forgetting the process-wide refusal is this function's whole job (#1425)
  projectUnreadable = null;
}
