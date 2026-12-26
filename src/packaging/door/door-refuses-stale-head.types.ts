/** A review the door could have posted: where GitHub attached it, the time it was submitted, and what it says. */
export interface Review { when: string; state: string; commit: string; body: string }

/** Where a review is attached, and the commit its body names when that is not the one it is attached to. */
export interface ReviewPlacement { commit: string; named?: string }

/** What one run of the door is given: the head, the verdict's opening line, and the state the stand-in `gh` answers from. */
export interface DoorScenario {
  head: string;
  /** The line the verdict file opens with. */
  opener: string;
  reviews?: Review[];
  /** The compare read fails. */
  compareFails?: boolean;
  /** The commit read fails with something that is not GitHub's "No commit found". */
  commitReadFails?: boolean;
  /** The commit the folder the door runs in is checked out at, or null for a folder that is no checkout. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the fixture runs a left-out checkout in the test's own folder, and a test passes null for a folder that is no checkout
  checkout?: string | null;
  /** The verdict file cannot be written. */
  readOnlyVerdict?: boolean;
  /** `GIT_DIR` names another checkout, at this commit. */
  gitDirAt?: string;
  /** The `bash` compatibility level the door runs at. */
  bashCompat?: string;
}

/** What one run of the door left behind: its exit status, the `gh` calls it made, its error text, and the verdict files after it ended. */
export interface DoorRun { status: number | null; calls: string[]; stderr: string; verdictAfter: string; kept: string | null }

/** One case of the door's behaviour, run against a door script, which fails the test when the door does not do what the case says. */
export type DoorCase = (door: string) => void;

/** A copy of the door under a temporary directory, with the directory that holds it so the caller can remove it. */
export interface DoorCopy { copy: string; directory: string }

/** A deliberate break of one place in the door: the text to find, what to put in its place, and the cases that must then fail. */
export interface DoorMutant { name: string; from: string; to: string; breaks: string[] }
