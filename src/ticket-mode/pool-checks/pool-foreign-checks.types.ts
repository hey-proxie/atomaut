// @ts-check
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** One finished run of a watch pass, and what the pass read of its open pull requests. */
export type PassRead = Readonly<{ entry: Entry; open: readonly Readonly<{ url: string; read: PullFeedback }>[] }>;

export type ForeignRedsRead = Readonly<{
  names: ReadonlySet<string>; onMain: ReadonlySet<string>; mainPassing: ReadonlySet<string> | null;
  /** The checks whose newest run on the default branch's head has not concluded, or null when the host does not say or main could not be read: a check in neither list is then taken to be running. */
  mainPending: ReadonlySet<string> | null;
  /** The default branch, or null when main was not read. */
  mainBranch: string | null;
}>;

/** The checks failing where the run cannot mend them, for the open pull request at a URL of an entry. */
export type ForeignReds = (entry: Entry, url: string) => Promise<ForeignRedsRead>;

/** What a pass read of the head of a repository's default branch: the checks failing there, and the ones it reports as passing (A11-215). */
export type MainRead = Readonly<{ failing: ReadonlySet<string>; passing: ReadonlySet<string> | null; pending: ReadonlySet<string> | null; branch: string | null }>;

/** The repository whose default branch was asked about, and the answer for one that could not be read. */
export type MainAsked = Readonly<{ repository: string; unread: MainRead }>;
