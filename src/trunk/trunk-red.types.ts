/** WHAT TO READ TO KNOW WHETHER A REPOSITORY'S `main` IS RED (#3079). `recheckJob` is `null` where no workflow re-runs the suite at the parent.
 * `eventFilters` are the `event=<name>` filters asked for, one call each, and `[]` asks for none (the primary's `trunk.yml` runs on `main` only). `crossRepoLeg`
 * says a red `cross-repo` job counts as red `main` although the run reads `success` (agent-org#539).
 */
export type TrunkSource = { repo: string, repoKey: string, workflow: string, testJob: string, recheckJob: string | null, eventFilters: readonly string[],
  crossRepoLeg: boolean };

/** The re-check's answer and the failing tests on each side, from which whose failure a red is gets decided. */
export type AttributionInput = { recheck: "pass" | "fail" | "unknown"; pushFailingTests: string[] | null; parentFailingTests: string[] | null; };

/** Whose failure a red is: the merge's own, one it inherited from the parent, or not known. */
export type Attribution = { kind: "own" | "inherited" | "unknown"; shared: string[]; };

/** The newest verdict run: its id, commit, conclusion, page and event. */
export type VerdictRun = { id: number; head_sha: string; conclusion: string; html_url: string; event?: string; };

/** One annotation of a check run, as the re-check wrote it. */
export type CheckAnnotation = { message?: string; };

/** What the re-check recorded: its answer, and the failing tests it saw on the parent. */
export type RecheckAnswer = { result: "pass" | "fail" | "unknown"; parentFailingTests: string[] | null; };

/** The body of a runs read: its workflow runs, or nothing. */
export type VerdictRunPayload = {
    workflow_runs?: {
        id: number; head_sha: string; status: string; conclusion: string | null;
        html_url: string; created_at: string; event?: string;
    }[];
} | null;
