import type { decide } from "../tick/tick-decisions-and-flags.ts";
import type { claimReading } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import type { performRelease } from "../../wake/ci-class-and-spares.ts";

/** The options of the `row` fixture: its labels, and the fields it adds. */
export type FixtureRowOptions = { labels?: string[]; extra?: object; };

/** A claim comment as the code host holds it: its body, when it was posted, and who posted it. */
export type Comment = { body: string; createdAt: string; author: { login: string } };

/** A release the tick orders: the row, its holder, why, and what the holder had open. */
export type Release = { row: number; session: string; why: string; idleMinutes: number | null; edges?: number[]; answer?: string; mergedPr?: number;
  openPrs?: number[] };

/** An order the tick makes for a claimed row. */
export type Order = { session: string; cause: string; causeKey: string; prompt: string; release?: Release; resume?: boolean };

/** The facts `claimReading` is read from. */
export type Facts = Parameters<typeof claimReading>[0];

/** The claim stalls `decide` is given. */
export type Stalls = NonNullable<Parameters<typeof decide>[0]["claimStalls"]>;

/** What the fake git and filesystem answer, set per test. */
export interface World {
  /** Minutes ago of the newest own commit on the branch / on origin's copy; left out for none. */
  commit?: number; push?: number;
  /** `git status` lines (each `" M file"`) and the mtime of each file, in minutes ago. */
  dirty?: { file: string; ago: number }[]; unpushed?: number; worktreeExists?: boolean; refExists?: boolean;
  /** Whether `refs/remotes/origin/<branch>` exists (a pushed branch), as opposed to the local one. */
  originRef?: boolean;
  /** A git command that exits with this status, whatever it is asked. */
  broken?: number;
}

/** A pane's label and status, as herdr lists it. */
export type Agent = { label: string; status: string };

/** The options of `said`: the minutes before now, the author, the body and the reference time. */
export interface SaidOptions {
  minutesAgo: number;
  author?: string;
  body?: string;
  ref?: number;
}

/** Writes a claim comment, given how many minutes before now it was posted. */
export type CommentWriter = (minutesAgo: number) => Comment;

/** What the fake git answers: its exit status and its output. */
export type GitAnswer = { status: number; out: string };

/** One label edit a row received: the labels removed and the labels added. */
export interface LabelEdit {
  removed: string[];
  added: string[];
}

/** The argument of a label edit: the labels to remove and the labels to add. */
export interface LabelEditRequest {
  remove: string[];
  add: string[];
}

/** Any member of the fake code host's rows: called with whatever it is given. */
export type HostMember = (...given: unknown[]) => unknown;

/** The options of a fake release host. */
export type ReleaseHostOptions = { world?: World; spare?: boolean; agents?: Agent[]; closeFails?: boolean;
  declineStatus?: number;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out gives the default labels, and `null` is a refused label read, which the release test passes
  labels?: string[] | null;
  wasNotReady?: boolean };

/** One exec the release made: the program, its arguments, and its working directory. */
export type ExecCall = { cmd: string; args: string[]; cwd: string };

/** The working directory an exec ran in. */
export interface ExecOptions {
  cwd: string;
}

/** One exec a spawn made: its arguments, and its working directory. */
export interface SpawnExecCall {
  args: string[];
  cwd: string;
}

/** Everything a release host recorded. */
export type ReleaseSeen = { runs: string[][]; execs: ExecCall[]; gh: string[][]; warns: string[]; cycles: Parameters<ReleaseDependencies["cycle"]>[0][];
  kept: Record<number, unknown>; dropped: string[] };

/** The request `performRelease` takes. */
export type ReleaseRequest = Parameters<typeof performRelease>[0];

/** The dependencies `performRelease` takes. */
export type ReleaseDependencies = Parameters<typeof performRelease>[1];

/** The options of a spawn host: the kept record, the claim's exit status, and whether the tree is gone or vanishes. */
export type SpawnHostOptions = { kept?: { worktree: string; branch: string; from: string; at: number; why: string; dirty: number; unpushed: number }; claimStatus?: number; treeGone?: boolean; vanish?: boolean };
