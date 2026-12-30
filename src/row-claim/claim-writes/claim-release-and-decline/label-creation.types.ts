import type { runBatch } from "../../../work-gate/reads/read-memo-and-exit/first-wave-batch.ts";

/** The batch that creates labels together, and the repository they are created in. */
export type LabelEnsure = { batch?: typeof runBatch; repo?: string; };
