import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What a fix request is built from: the team it is filed in, the repository, the check, the pull requests it holds and the error lines of its log, which may be none. */
export type FixFacts = Readonly<{ team: string; repository: string; check: string; pulls: readonly string[]; lines: readonly string[] }>;

/** One check held with no owner, and what the held pull requests say of it. */
export type Held = { repository: string; check: string; pulls: string[]; lines: readonly string[] };

/** One entry of the board's queue. */
export type QueueEntry = Queue["entries"][number];

/** A pull request of a finished run, with its check record, and whether it is still open. */
export type UnownedPull = { url: string; record: CheckHead; open: boolean };

/** One check a held pull request names with no owner, in one pull request of one repository. */
export type HeldUnowned = { repository: string; check: string; url: string; lines: readonly string[] };
