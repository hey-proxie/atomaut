/** The runner every read of this audit goes through, unless a caller hands in its own. */
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../../plugins/rows.ts";

/**
 * The timeout for each read the audit makes. A bound meant for one read would cut a complete read short as the repository grows, and a check that dies as its population grows stops running when it matters most.
 */
const CALL_MS = 10 * 60_000;

export const defaultReadRun: RowsRun = (commandArguments) => rows().gateRun({ timeoutMs: CALL_MS, capture: false })(commandArguments);
