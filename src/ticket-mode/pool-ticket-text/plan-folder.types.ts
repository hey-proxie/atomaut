/** Says whether a claim on a plan folder is still the last one made. */
export type IsLatestClaim = () => boolean;

/**
 * A ticket's folder `directory`, the files `returned` that were just put in its `paths/`, and the pattern `plan` a plan file's title matches. `drops` is `"plans"` when `returned` is not all the tracker holds, and `moves`
 * says whether anything may move.
 */
export type PlanFolder = Readonly<{ directory: string; returned: readonly string[]; plan: string; drops?: "all" | "plans"; moves?: IsLatestClaim }>;

/** A ticket's folder `directory` whose plan files are being moved, and whether they still may. */
export type FolderMoves = Readonly<{ directory: string; moves: IsLatestClaim }>;

/** One `file` of such a folder being moved. */
export type FolderMove = FolderMoves & Readonly<{ file: string }>;

/** What is done in a plan folder during one turn there. */
export type FolderWork<T> = () => Promise<T>;

/** Starts one move in a plan folder. */
export type StartMove = () => Promise<void>;

/** The files of a plan folder being sorted: those `there` that were just put in it, all the plain files `onDisk`, and the `current` plan. */
export type FolderFiles = Readonly<{ there: readonly string[]; onDisk: readonly string[]; current: string; plan: string; drops?: "all" | "plans" }>;

/** What `paths/` keeps, the `superseded` plan files among those just put in it, and the other files `dropped` from it. */
export type SortedPlanFolder = Readonly<{ kept: readonly string[]; superseded: readonly string[]; dropped: readonly string[] }>;

/** What `paths/` keeps of the files put in it, and where the plan files among them that are superseded are. */
export type SettledPlanFolder = Readonly<{ kept: readonly string[]; superseded: readonly string[] }>;

/** What a re-plan keeps of its stale plan: the `copies` in `previous-plan/`, the titles of the `superseded` stamped plans the tracker still holds, and the title of the `current` one, null when there is none. */
export type PreviousPlan = Readonly<{ copies: string[]; superseded: readonly string[]; current: string | null }>;
