import type { RecentRunRead } from "../plugins/contracts/code-host-rows-classes.types.ts";
import type { LogReadFlags } from "./ci-log-lines.types.ts";
import type { CiFailureClass } from "./ci-failure-class.ts";
import type { HeldOrder, ReleasedOrder, RedPr, Run } from "../ci-failure-class/shared-failure-groups.types.ts";
import type { IncidentRow, LogWriter, StandingInput } from "../ci-failure-class/shared-failure-rows.types.ts";

/** The route a failure class sends its red check down. */
export type CiFailureRoute = "owner" | "rerun-once" | "cross-repo-incident" | "rerun-after-reset" | "push-or-update-branch";
/** What is known about one red check. The four booleans are computed in code; `rerunAlready` is whether this run was already rerun once. */
export type CiFailureFacts = {
  /** The same test is red on `main` at the same time. */
  redOnMain: boolean;
  /** The same test is red on other open pull requests at the same time. */
  redOnOtherPrs: boolean;
  /** The test reads outside its repository (another repository's checkout, the network, the host). */
  readsOutsideRepository: boolean;
  /** The error text is a rate limit or a runner that was lost. */
  rateLimitOrRunnerLost: boolean;
  rerunAlready: boolean;
  /**
   * agent-org#1524: the acceptance gate could not read the diff, because the merge commit the run checked out has no parents (a superseded merge). A rerun checks out that same
   * commit, so it cannot clear it. Absent is `false`, so a caller that does not read it is today's classifier.
   */
  staleMergeRef?: boolean;
};
/** The facts of one red check, with its error lines. */
export type CiFailure = CiFailureFacts & { errorLines: readonly string[] };
/** The classifier's answer for one red check: its class, its route and who chose them. */
export type CiFailureDecision = {
  failureClass: CiFailureClass;
  route: CiFailureRoute;
  /** `jev` when the provider chose the class, else `none`. */
  via: "jev" | "none";
  /** The provider's answer was replaced by the rule (or never asked); `reason` says why. */
  fellBack: boolean;
  reason?: string;
  confidence?: number;
};
/** The code host's program, as an injected seam: the arguments, the stdout back. The code host's operations below are run on it. */
export type Gh = (commandArguments: string[]) => string;
/** The pull request a red order is about: `repo` is `owner/name`, and `head8` is the head the order's cause key carries. */
export type RedPullRequest = { repo: string; number: number; head8: string };
/** A recent workflow run, as the code host reads it. */
export type WorkflowRun = RecentRunRead;
/** The scope of one red check's reads: its repository, the gh reader, the clock and the flags. */
export type ReadScope = { repo: string; gh: Gh; now: number; flags: LogReadFlags };
/** The options of {@link readCiFailure}: an injected clock and the flags. */
export type ReadCiFailureOptions = { now?: number; flags?: LogReadFlags };
/** The facts a route reads: whether this run was already rerun once. */
export type RouteFacts = { rerunAlready: boolean };
/** The facts of a run that are read from its repository's recent runs. */
export type RunFacts = { redOnMain: boolean; redOnOtherPrs: boolean };
/** The workflow, the branch and the clock of the other-branch read. */
export type OtherPrsScope = { workflow: string; branch: string; now: number };
/** The tick's dependencies: the red pull requests, the gh reader, and optionally the line writer and the clock. */
export type TickDependencies = { prs: readonly RedPr[]; run: Run; log?: LogWriter; nowMs?: number };
/** The tick's dependencies once the line writer and the clock are settled. */
export type ResolvedTickDependencies = TickDependencies & { log: LogWriter; nowMs: number };
/** The outcome of one tick: the orders that go out, the held and released ones, and the pull requests refreshed. */
export type TickResult<Order> = { orders: Order[]; held: HeldOrder[]; released: ReleasedOrder[]; refreshed: string[] };
/** The held and released orders of a tick, which are noted in the log. */
export type HoldOutcome = { held: HeldOrder[]; released: ReleasedOrder[] };
/** The scope the held orders are noted in: the open rows, the clock and the log. */
export type HoldNoteScope = { open: readonly IncidentRow[]; nowMs: number; log: LogWriter };
/** The inputs of the note on a held row that waits unclaimed: its key, and the scope it is read in. */
export type UnclaimedHeldRowInput = HoldNoteScope & { key: string };
/** The incident rows of a tick, with the clock, as the standing of a group reads them. */
export type TickIncidents = StandingInput;
/** A canned reply of the fake provider: its status, its body, or a thrown fetch. */
export type Reply = { status?: number; body?: unknown; throws?: boolean };
/** The options of the rig that builds the classifier's dependencies. */
export type RigOptions = { triage?: unknown; on?: boolean; reply?: Reply; readKey?: (path: string) => string };
/** One request the fake provider received, with its parsed body. */
export type FakeCall = { body: any };
/** A job of the fake code host: its steps, and its log. */
export type Job = { steps: { name: string; conclusion: string }[]; log: string };
/** The options of the test helper that opens pull requests behind their base. */
export type OpenBehindOptions = { behind?: number; refuse?: Record<string, string> };
/** The closed incident row a test seeds: its number, body and when its closing pull request merged, if it did. */
export type ClosedIncident = { number: number; body: string; mergedAt: string | null };
/** An order as far as a test reads its prompt. */
export type OrderPrompt = { prompt?: string };
