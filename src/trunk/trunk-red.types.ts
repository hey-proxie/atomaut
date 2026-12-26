import type { RowsRun } from "../plugins/contracts/code-host-rows.ts";
import type { WorkflowMarker } from "../trunk-red/trunk-marker-file.types.ts";

/** WHAT TO READ TO KNOW WHETHER A REPOSITORY'S `main` IS RED (#3079). `recheckJob` is `null` where no workflow re-runs the suite at the parent.
 * `eventFilters` are the `event=<name>` filters asked for, one call each, and `[]` asks for none (the primary's `trunk.yml` runs on `main` only). `crossRepoLeg`
 * says a red `cross-repo` job counts as red `main` although the run reads `success` (agent-org#539).
 */
export type TrunkSource = { repo: string, repoKey: string, workflow: string, testJob: string, recheckJob: string | null, eventFilters: readonly string[],
  crossRepoLeg: boolean };

/** Where a line that cannot be unsaid is written: the tick's stderr, or a test's lines. */
export type TrunkReport = (line: string) => void;

/** The seams and the repository of one trunk read: how `gh` is run, what is read (the primary project when omitted), where its markers live, and the clock and the line's destination. */
export type TrunkReadOptions = { run?: RowsRun, source?: TrunkSource, stateDir?: string, now?: number, report?: TrunkReport };

/** The one order a red `main` produces: who it is sent to, what it is about, and the prompt the session is given. */
export type TrunkRedOrder = {
    session: string; fallback?: string; cause: string; subject: string; discriminator: string;
    prompt: string; causeKey: string;
};

/** The pull request that introduced the red commit, with the session it carried, or `null` when none could be identified. */
export type OriginPr = { number: number; title: string; session: string | null; };

/** Everything a red `main` is read from: the run, its failing jobs and tests, the re-check and the origin pull request. */
export type TrunkRedFacts = {
    runId: number; url: string; sha: string; failedJobs: string[]; failingTests: string[] | null;
    recheck: "pass" | "fail" | "unknown"; parentFailingTests: string[] | null;
    originPr: OriginPr | null;
    repo?: string; repoKey?: string; event?: string; leg?: string;
};

/** The red itself; `null` for a `main` read and not red; `undefined` for one that could not be read. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- readTrunkRed gives null for a green main and undefined for a refused read, and the failure ledger ends a standing red on the first only
export type TrunkRedReading = TrunkRedFacts | null | undefined;

/** The re-check's answer and the failing tests on each side, from which whose failure a red is gets decided. */
export type AttributionInput = { recheck: "pass" | "fail" | "unknown"; pushFailingTests: string[] | null; parentFailingTests: string[] | null; };

/** Whose failure a red is: the merge's own, one it inherited from the parent, or not known. */
export type Attribution = { kind: "own" | "inherited" | "unknown"; shared: string[]; };

/** What the verdict of a repository's runs is read from. */
export type VerdictInput = {
    run: RowsRun; source: TrunkSource; answers: (any[] | null)[]; marker: WorkflowMarker | null;
    markerPath: string | null; now: number; report: TrunkReport;
};

/** The run lists of a repository's reads, one per event filter. */
export type RunListsAnswers = { answers: (any[] | null)[] };

/** The error a refused runs read threw. */
export type RunListsError = { error: unknown };

/** What the marker write and the verdict read need: the marker read before the runs, where it lives, the clock and the line's destination. */
export type NewestAfterRunsSeams = { marker: WorkflowMarker | null; markerPath: string | null; now: number; report: TrunkReport };

/** The newest verdict run: its id, commit, conclusion, page and event. */
export type VerdictRun = { id: number; head_sha: string; conclusion: string; html_url: string; event?: string; };

/** What the facts of the newest verdict run are read from: the read, the source and its repository, the run itself, and whether it read red. */
export type FactsSeams = { run: RowsRun; source: TrunkSource; repo: string; newest: VerdictRun; runRed: boolean };

/** A read that may be refused: it is called and what it answers is returned. */
export type ReadAttempt<T> = () => T;

/** One annotation of a check run, as the re-check wrote it. */
export type CheckAnnotation = { message?: string; };

/** What the re-check recorded: its answer, and the failing tests it saw on the parent. */
export type RecheckAnswer = { result: "pass" | "fail" | "unknown"; parentFailingTests: string[] | null; };

/** What a 404 on the runs read is told with: the marker, where it lives, the clock and the line's destination. */
export type NoSuchWorkflowSeams = { markerPath: string | null; now: number; report: TrunkReport };

/** The body of a runs read: its workflow runs, or nothing. */
export type VerdictRunPayload = {
    workflow_runs?: {
        id: number; head_sha: string; status: string; conclusion: string | null;
        html_url: string; created_at: string; event?: string;
    }[];
} | null;

/** A repository that may carry a key: the primary's carries none. */
export type KeyedRepository = { repoKey?: string; };

/** Who a red is sent to, and the way out when that seat cannot be woken. */
export type Addressee = { session: string; fallback?: string; };

/** A run the test fakes: its id, its event, its conclusion and when it was created. */
export type RunSpec = { id: number; event: string; conclusion: string; createdAt: string };

/** What the fake code host answers: the push and nightly runs, their jobs by run id, and which read is refused. */
export type FakeGhState = { push: unknown[], schedule?: unknown[], jobs: Record<number, unknown[]>, refuse?: "runs" | "push" | "jobs" };

/** A run the fake code host knows by its id and its commit. */
export type RunRef = { id: number, head_sha: string };
