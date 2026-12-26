import type { TreeRemover, Family, Pause } from "./index.types.ts";
import type { recordRemoval } from "../worktree/worktree-removal.ts";
import type { RemovalBudget } from "./run-options.ts";
import type { BeforeListing } from "../lib/state-files/set-aside.types.ts";
/** The removal call, the removal log's writer and the family of one recorded removal. */
export type RemoveRecordedOptions = { remove: TreeRemover; record: typeof recordRemoval; family: Family["family"]; };
/** Whether a path's worktrees may be removed: refused with the first reason, or not refused. */
export type ClaimCheck = { refused: false; } | { refused: true; reason: string; };
/** The line the removal log writes before a removal: the path, who asks, why, and the detail. */
export type RemovingLine = { path: string; caller: string; reason: string; branch: null; detail: string | undefined; };
/** Gives the path a removal takes its tree from. */
export type PathTaker = () => string;
/** The path, the temp root it must be under, the removal call and the target a removal takes. */
export type RemoveTreeRequest = { path: string; tmpRoot: string; remove: TreeRemover | undefined; takeTarget: PathTaker; };
/** One child of a tree being removed, whether it is a directory, and what the removal runs under. */
export type RemovalChild = { child: string; isDirectory: boolean; walk: RemovalWalk; };
/** What one removal from the leaves runs under: the budget, the pause after each removal, and, for a set-aside tree alone, what runs before a directory is listed. */
export type RemovalWalk = { budget: RemovalBudget; pause: Pause; beforeListing?: BeforeListing | undefined; };
/** One removal call: it removes an entry, or throws when it cannot. */
export type RemovalCall = () => void;

/** Where one removal of a tree stands: whether it failed and why, whether it is gone, and the path it now stands at. */
export type RemovalOutcome = { failure: string | null; finished: boolean; path: string; };
