/** A workflow run as the fake GitHub lists it: its id, its commit and its conclusion. */
export type RunOptions = { id: number; conclusion: string | null; createdAt: string };
/** A run of a workflow, by its id and the commit it ran at. */
export type RunFixture = { id: number; head_sha: string };
/** The workflow runs a listing of GitHub holds. */
export type WorkflowRuns = { workflow_runs: RunFixture[] };
/** A merged pull request the fake code host holds, with the labels its row carries. */
export type PullFixture = { number: number; title: string; labels: { name: string }[] };
/** The state the fake code host is built from: the runs it lists, and the pull requests their heads came from. */
export type FakeGhState = { runs: unknown, pulls?: PullFixture[] };
/** An order of the trunk-red tick, as these tests read it. */
export type TickOrder = { cause: string, session: string, causeKey: string, prompt: string };
