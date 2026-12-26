/**
 * The types of `trace-github-reading.ts`: the inputs of what a trace run reads of GitHub, and the kept validators.
 */
import type { ProjectDeclaration } from "../../project/project-config.types.ts";
import type { PullRequest } from "../../readings/wakes-per-row.ts";
import type { budgetedGh } from "./github-budget.ts";
import type { openStore } from "../store.ts";

/** The kept validators as the reader reads them: whether a path is unchanged, and forgetting one. */
export type KeptValidators = { unchanged: (path: string) => boolean; forget: (path: string) => void; };

/** The inputs of one GitHub read of a trace run: the declaration, the repositories, the window, the budget and the store. */
export type GithubReadRun = { declaration: ProjectDeclaration; rowRepo: string; since: number; now: number; budget: number; storePath: string; store: ReturnType<typeof openStore>; };

/** The inputs of reading the listings and the package moves before the merged reading. */
export type ListingsAndMovesRead = { declaration: ProjectDeclaration; rowRepo: string; since: number; now: number; budget: number; gh: ReturnType<typeof budgetedGh>; };

/** The inputs of reading the merged rows and the named subjects into the store. */
export type MergedAndNamedRead = { store: ReturnType<typeof openStore>; pulls: PullRequest[]; rowRepo: string; since: number; gh: ReturnType<typeof budgetedGh>; validators: KeptValidators; };
