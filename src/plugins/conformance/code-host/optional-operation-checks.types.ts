/** Types of the conformance checks of the optional operations a code host may leave out. */

import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { Offering } from "../../has-features.types.ts";

/** An operation of a code host, called with no argument, that answers a promise. */
export type PromiseCall = () => Promise<unknown>;

/** A repository and a path in it, as the checks of contract 4.5 name them. */
export type RepositoryPathAddress = Readonly<{ repository: string; path: string }>;

/** A code host that has the optional read of a path in a repository (contract 4.5). */
export type ReadsRepositoryPath = Offering<CodeHost, "readRepoPath">;
