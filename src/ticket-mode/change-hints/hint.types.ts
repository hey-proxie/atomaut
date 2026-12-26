import type { SourceName } from "./event-source.types.ts";

/**
 * "Read this now": a pull request that closed (`closed`) or was opened again (`reopened`), one whose state may have changed (`state`), one that changed (`pull`), a number that is an issue or a pull request (`issue`), or a finished check of a commit (`check`). A hint never says what the state is: the read does.
 */
export type ChangeHint = Readonly<{ kind: "closed" | "reopened" | "state" | "pull" | "issue" | "check"; repo: string; number: number | null; sha: string | null }>;

/** Where hints come from. `start` reports them as they arrive and returns what stops the source. `poll` is the board's own timers, which report none. */
export type ChangeHintSource = Readonly<{ name: SourceName; start(report: (hints: readonly ChangeHint[]) => void): () => void }>;
