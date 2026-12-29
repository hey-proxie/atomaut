import type { CheckAnnotation, ListedRun, WorkflowRun } from "../../contracts/code-host-rows/answer-shapes.types.ts";
import type { ApiBudgetReading, CheckRunBrief, OriginPull } from "../../contracts/code-host-rows-queue.types.ts";

/** What a test seeds for this section beyond the world's rows and pull requests. */
export type FakeQueue = {
  /** The sha of the tip of `main` (the sweep and the table read it); `null` is a tip that cannot be read. */
  mainSha: string | null | Error;
  /** How many check runs a commit carries, by sha (the sweep's question); a sha not here carries none. */
  checkRunTotals: Map<string, number | Error>;
  /** The check runs of a commit, by sha; a sha not here has those of the pull request whose head it is, else none. */
  checks: Map<string, readonly CheckRunBrief[] | Error>;
  /** The runs of a workflow on `main` for an event filter, by `<repo> <workflow> <event filter, or empty>`, newest first; `null` is an answer that carries no list. */
  trunkRuns: Map<string, WorkflowRun[] | null | Error>;
  /** The annotations of a check run, by id; one not here has none. */
  annotations: Map<string, CheckAnnotation[] | null | Error>;
  /** The pull request GitHub associates with a commit, by sha; one not here has none. */
  originPulls: Map<string, OriginPull | null | Error>;
  /** The runs the table's trunk line lists in the checkout's repository, by workflow; one not here has no runs. */
  checkoutRuns: Map<string, ListedRun[] | null | Error>;
  /** The runs of a workflow other than `trunk.yml` on `main` (the org watch reads), by workflow; `trunk.yml` is the world's `trunkRuns`. */
  runsOnMain: Map<string, WorkflowRun[] | Error>;
  /** The API budget the table reads, or `null` for a pool pair that cannot be read. */
  budget: ApiBudgetReading | null;
  /** The workflows dispatched, in order; and why a dispatch is refused (or `null`), and a hook called as one is made, before it is refused or recorded. */
  dispatched: string[];
  dispatchRefusal: string | null;
  onDispatch: ((workflow: string) => void) | null;
};

/** The status and the stderr of a `gh` call that failed, as the error it throws carries them. */
export type GhFailure = { status: number; stderr: string };

/** The stderr a failed `gh` call's error carries, when it carries one. */
export type MaybeStderr = { stderr?: string };
