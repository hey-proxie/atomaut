// @ts-check
/** The types of the release fixture: the install it makes and the history of its mirror. */

/** A tool installed at release `v0.1.0`: its version folder, and the merge commits that release holds and does not. */
export type ToolRelease = Readonly<{ root: string; released: string; unreleased: string }>;

/** The merge commits of the fixture's mirror: the one `v0.1.0` holds, and the one after it. */
export type ReleaseHistory = Readonly<{ released: string; unreleased: string }>;
