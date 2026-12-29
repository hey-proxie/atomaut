/** WHAT TO READ TO KNOW WHETHER A REPOSITORY'S `main` IS RED (#3079). `recheckJob` is `null` where no workflow re-runs the suite at the parent.
 * `eventFilters` are the `event=<name>` filters asked for, one call each, and `[]` asks for none (the primary's `trunk.yml` runs on `main` only). `crossRepoLeg`
 * says a red `cross-repo` job counts as red `main` although the run reads `success` (agent-org#539).
 */
export type TrunkSource = { repo: string, repoKey: string, workflow: string, testJob: string, recheckJob: string | null, eventFilters: readonly string[],
  crossRepoLeg: boolean };

/** The newest verdict run: its id, commit, conclusion, page and event. */
export type VerdictRun = { id: number; head_sha: string; conclusion: string; html_url: string; event?: string; };

/** The body of a runs read: its workflow runs, or nothing. */
export type VerdictRunPayload = { workflow_runs?: RunRow[] } | null;

/** One workflow run as the runs read lists it. */
export type RunRow = { id: number; head_sha: string; status: string; conclusion: string | null; html_url: string; created_at: string; event?: string };
