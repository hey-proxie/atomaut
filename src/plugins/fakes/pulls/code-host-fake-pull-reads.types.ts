import type { DefaultBranchRed } from "../../contracts/code-host/ci.types.ts";
import type { Pulls } from "../repository/code-host-fake-state.types.ts";

export /** What the fake holds for the reads: the pull requests, the repositories a test seeded, the default branches, the account the fake acts as, and where each read is recorded. */
type ReadsState = { pulls: Pulls; repositories: Set<string>; defaultBranches: Map<string, DefaultBranchRed>; login: string | null; calls: string[] };

/** Whether an author is ignored by a read of a pull request's reviews or comments. */
export type AuthorFilter = (author: string) => boolean;
