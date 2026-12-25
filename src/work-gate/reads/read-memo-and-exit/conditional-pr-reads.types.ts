import type { GhRun } from "../../index.types.ts";
import type { KeptRepository } from "./kept-reads-store.types.ts";
import type { ConditionalReads, Listed } from "./conditional-reads.types.ts";

/** The inputs of `conditionalPrs`: the command runner and the conditional reader of the repository. */
export type PrReadsInput = { run: GhRun; conditional: ConditionalReads; };

/** The inputs of `keptOrAsked`: the command runner, the conditional reader and the listed pull requests. */
export type KeptOrAskedInput = { run: GhRun; conditional: ConditionalReads; listed: Listed[]; };

/** The inputs of `readWholeAndKeep`: the command runner, the conditional reader and the kept repositories. */
export type ReadWholeInput = { run: GhRun; conditional: ConditionalReads; all: Record<string, KeptRepository>; };
