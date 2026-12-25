/** A worktree of an instance as the teardown reads it: its path, whether it is clean and whether its commits are merged. */
export type WorktreeReading = { path: string; clean: boolean | "unknown"; merge: "merged" | "not-merged" | "unknown" };
/** One workspace herdr lists: its label, its id and its agent status. */
export type HerdrWorkspace = { label: string; workspace_id: string; agent_status: string };
/** The options of the fake herdr: whether closing a workspace is refused. */
export type TeardownHerdrOptions = { refuseClose?: boolean };
