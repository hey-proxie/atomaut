// @ts-check
/** The types of the release fixture: the install it makes and the history of its mirror. */
import type { StandIn } from "../../../lib/stand-ins/stand-in-programs.test.support.types.ts";

/** A tool installed at release `v0.1.0`: its version folder, the merge commits that release holds and does not, and the `git` that answers for its mirror. */
export type ToolRelease = Readonly<{ root: string; released: string; unreleased: string; git: StandIn }>;

/** The merge commits of the fixture's mirror: the one `v0.1.0` holds, and the one after it. */
export type ReleaseHistory = Readonly<{ released: string; unreleased: string }>;
