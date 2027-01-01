import type { claimRefusal, recordRemoval } from "../worktree/worktree-removal.ts";
import type { CompileCacheCount } from "./compile-cache-entries.types.ts";
import type { defaultRun } from "./open-pull-requests.ts";
import type { RemovalBudget } from "./run-options.ts";
/** What family a name belongs to, and what it says about it. */
export type Family = { family: "review", pr: number } | { family: "scratchpad", session: string, project: string } | { family: "fixture", prefix: string } | { family: "doomed" } | { family: "aged" } | { family: "compile-cache" } | { family: "unknown" };
/** Whose a path is and which filesystem it is on, or `"unknown"`. */
export type PathStatus = "unknown" | { uid: number, dev: number };
/** `agedOwner`: the user whose entries the aged family may sweep (A11-348); without it a name from no family is unrecognised. `owner`: whose a path is. */
export type Authorities = { openPrs: Set<number> | "unknown", held: Set<string> | "unknown", selfSessions: Set<string>, now: number, windowMs?: number, fixtureWindowMs?: number, mtime?: (path: string) => number | "unknown", agedOwner?: number, owner?: (path: string) => PathStatus };
/** What the janitor decided about one path: remove it or refuse it, with the family it belongs to and the reason. */
export type Verdict = { path: string, family: Family["family"], verdict: "remove" | "refuse", reason: string };
/** The call that removes one tree at a path; `false` when the removal did not finish. */
export type TreeRemover = (path: string) => boolean | undefined;
/** Waits the given number of milliseconds before the next removal. */
export type Pause = (ms: number) => void;
/** The options one prune run is given: what to remove, where to look, and the seams a test replaces. */
export type PruneDependencies = {
    dryRun?: boolean; now?: number; windowMs?: number; fixtureWindowMs?: number; env?: NodeJS.ProcessEnv;
    run?: typeof defaultRun; procRoot?: string; remove?: TreeRemover;
    claim?: typeof claimRefusal; record?: typeof recordRemoval; pause?: Pause;
    maxRemovals?: number; maxExamined?: number; maxMs?: number; families?: Family["family"][]; uid?: number; owner?: (path: string) => PathStatus;
};
/**
 * `tmpEntries` is how many entries the root held when the run began, read before any removal. `candidates` is every path the walk found and `examined` the ones this run looked at, so the difference is what the run's budget left for the next one. `partial` is a tree whose removal began and was stopped at a leaf by the budget: it is neither removed nor failed.
 */
export type PruneReport = { tmpEntries: number | "unknown", examined: number, candidates: number, removable: Verdict[], refused: Verdict[], removed: string[], partial: string[], failed: { path: string, reason: string }[], compileCache?: CompileCacheCount };
/** A path that could not be removed, and why. */
export type FailedRemoval = { path: string, reason: string };

/** The state one prune run carries from its start to the end of its sweep. */
export type SweepRun = { temporaryRoot: string; deps: PruneDependencies; now: number; windowMs: number | undefined; fixtureWindowMs: number | undefined; env: NodeJS.ProcessEnv; owner: ((path: string) => PathStatus) | undefined; uid: number | undefined; maxExamined: number; strings: string[] | "unknown"; readOpenPrs: () => Set<number> | "unknown"; budget: RemovalBudget; report: PruneReport; read: { other: number; aged: number; }; stopAt: number; };
