import type { CodeHostRows } from "../../../../src/plugins/contracts/code-host-rows.types.ts";
import type { RowsReadouts } from "../../../../src/plugins/contracts/code-host-rows-readouts.types.ts";

/** The operations of this section. */
export type ReadoutsRows = Pick<CodeHostRows, keyof RowsReadouts>;

/** The timeout and output limit a program runs under, as its probe asks for them. */
export type ProgramLimits = { timeoutMs: number; maxBuffer: number };
