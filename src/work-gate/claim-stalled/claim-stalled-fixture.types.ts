/** A claim comment as the code host holds it: its body, when it was posted, and who posted it. */
export type Comment = { body: string; createdAt: string; author: { login: string } };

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

/** The options of `said`: the minutes before now, the author, the body and the reference time. */
export interface SaidOptions {
  minutesAgo: number;
  author?: string;
  body?: string;
  ref?: number;
}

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
