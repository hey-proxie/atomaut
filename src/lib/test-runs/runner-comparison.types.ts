/**
 * A runner's facts, as the comparison is handed them: one of a tool checkout, a worktree or a CI run, or any of them `unreadable`.
 */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- null is a version looked for and not found (readWorktree, readToolCheckout, ciVersion in tool-version-agreement.ts), and the key is left out by a fact of another kind or an unreadable one (worktreeFacts, installedFact, ciFact)
export type RunnerFact = { kind: "tool" | "worktree" | "ci"; runner: string; version?: string | null; commit?: string; resolved?: string | null; declared?: boolean; resolvesNewest?: boolean; unreadable?: string };

/** One runner's verdict against the newest release tag, with the words the report prints for it. */
export type RunnerReading = { kind: RunnerFact["kind"]; runner: string; version: string | null; verdict: "current" | "behind" | "returned" | "none" | "unknown" | "unread"; detail: string };

/** The comparison of every runner with the newest release tag: the newest tag, its age, each reading, and the signals among them. */
export type Agreement = {
  newest: string | null; newestCutAt: number | null; cycleMs: number; unreadable: string | null; readings: RunnerReading[];
  signals: { runner: string; kind: string; version: string | null; newest: string; detail: string }[];
};

/** The facts `agreement` compares: the clock, the tool's remote tags, when the newest was cut, each runner's fact and one cycle. */
export type AgreementInput = { now: number; tags: string[] | null; newestCutAt: number | null; runners: RunnerFact[]; cycleMs: number; };

/** The facts behind an `Agreement` that has no newest tag to compare with: the tags that could not be used, the runners and one cycle. */
export type NothingToCompareInput = { tags: string[] | null; runners: RunnerFact[]; cycleMs: number };

/** The newest stable tag, and whether it is older than one release cycle (null when its age could not be read). */
export type NewestStanding = { newest: string; stale: boolean | null; };
