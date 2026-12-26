/**
 * A path a run claims that a merged pull request moved (HEY-444). `from` is the path as the run names it and `to` its new name, or null when git reports none (it was split or removed), both as `<repo>:<path>`.
 * `pull` is the pull request, `commit` the commit that moved it and `at` that commit's time. `replan` is set on a queued run whose plan has to be written again for it: `due` before its worker starts, or `cannot` when the board has no way to.
 */
export type MovedPath = Readonly<{ from: string; to: string | null; pull: number; commit: string; at: string; replan?: "due" | "cannot" }>;

/** A move as a re-plan's brief tells it, with the files its pull request added, as `<repo>:<path>`. */
export type ReplanMove = MovedPath & Readonly<{ added: readonly string[] }>;
