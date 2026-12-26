import type { GhRun } from "../../index.types.ts";
import type { ConditionalReads, PageGetter } from "./conditional-reads.types.ts";
import type { KeptRepository } from "./kept-reads-store.types.ts";

/** What the conditional open rows read is given: how `gh` is run, and the conditional reader of the repository. */
export type OpenRowsReadInput = { run: GhRun; conditional: ConditionalReads; };

/** The open issues of a repository as the REST listing gives them: their numbers, and a signature that changes with any of them. */
export type OpenIssueListing = { numbers: number[]; signature: string; };

/** What keeping the listed rows is given: the state directory, the clock, the repository, every kept repository, its listing and its rows. */
export type KeepListedRowsInput = { dir: string; now: number; repo: string; all: Record<string, KeptRepository>; listing: OpenIssueListing | null; rows: any[] | null; };

/** One page of the open issues: the stamps gathered so far, the getter for the REST listing, the repository and the page asked for. */
export type IssuePageInput = { stamps: string[]; get: PageGetter; repo: string; page: number; };
