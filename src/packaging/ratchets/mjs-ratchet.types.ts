import type { Baseline } from "@hey-proxie/toolchain/mjs-ratchet";

/** The inputs of a scratch tree: the script files to write, and the baseline listing beside them. */
export type ScratchTreeInputs = { files: string[]; baseline: Baseline };
