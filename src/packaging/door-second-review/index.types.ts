/** A review as the `gh` stand-in answers it: the commit it was written at, its state and time, and its text, and the user who posted it. */
export interface Review { when: string; state: string; commit: string; body: string | null; user?: string; id?: number }

/** The parts of a fixture diff: the hunk's first line, the blob index line it is drawn from, and the lines added to it. */
export interface DiffSpec { hunkStart: number; index: string; added: string[] }

/** The fields a fixture review is written from; `body` defaults to the verdict line naming `commit`. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out writes the default verdict line, and `null` is a review GitHub gives with no body, which the door test passes
export interface ReviewFields { commit: string; state: string; when: string; body?: string | null }

/**
 * `kept` is the copy of the verdict file the door leaves beside it when it refuses, or null when it left none.
 * The board records a refused re-review's reasons from this copy, since they would otherwise exist only in the reviewer's pane.
 */
export interface SecondReviewRun { status: number | null; calls: string[]; stderr: string; kept: string | null }

/** One door run against the `gh` stand-in: the head, the reviews and the failures the stand-in answers with, and what the door posts. */
export interface Scenario {
  head: string;
  reviews?: Review[];
  verdict?: "convinced" | "not-convinced" | "needs-decision";
  opener?: string;
  /** A `gh` read that fails, named by what it was reading. */
  failing?: "reviews" | "compare" | "checks" | "user";
  /** The account the door posts as, which `gh api user` answers (agent-org#514). Default: the one every door-posted review comes from. */
  account?: string;
  /** What follows the verdict line in the verdict file; a superseding verdict names the review it supersedes here (agent-org#514). */
  body?: string;
  /** The check runs that concluded `failure`, by commit (a11ign#3199). A commit absent here has only a passing check run. */
  failedChecks?: Record<string, string[]>;
}

/** Runs the door against one scenario, once per distinct scenario, and returns what it made. */
export type DoorRunner = (scenario: Scenario) => SecondReviewRun;
