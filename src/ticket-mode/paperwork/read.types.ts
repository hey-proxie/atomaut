import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { Sides } from "../../test-titles/test-titles-cli.types.ts";
import type { Paperwork, TicketFacts } from "./misses.types.ts";

/** What the check of a pull request at `head` answers. */
export type PaperworkRead = Paperwork & Readonly<{ head: string; /** The pull request is merged or closed, so nothing was checked. */ isSettled?: boolean }>;

/** The outside calls a paperwork read makes: the code host, the clones, `git` in them, the titles and the ticket. */
export type ReadSeams = Readonly<{
  state: (url: string) => Promise<ReviewState | null>;
  /** The clones of the host, by key. */
  clones: Readonly<Record<string, string>>;
  /** `git` in a clone, its output; rejects when git cannot answer. */
  git: (clone: string, arguments_: readonly string[]) => Promise<string>;
  titles: (arguments_: Readonly<{ base: string; head: string; checkout: string }>) => Sides;
  /** What the run's ticket and plans state, or null for a pull request no run holds. */
  ticket: () => Promise<TicketFacts | null>;
}>;

/** A pull request's clone, the clone's key, and `git` in it. */
export type Clone = Readonly<{ tree: string; clone: string; git: (arguments_: readonly string[]) => Promise<string> }>;

/** The two commits a pull request's diff is between. */
export type Commits = Readonly<{ base: string; head: string }>;
