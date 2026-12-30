/** The conformance checks of the optional rows group (contract 1.10): what its operations answer, which reads and writes must throw when refused, and the rules for arming. */

import type { Subject } from "../rows-support.types.ts";
import type { Conditional } from "../suite.types.ts";
import { ARMING_CHECKS } from "./rows-checks/arming-checks.ts";
import { ASYNC_CHECKS } from "./rows-checks/async-checks.ts";
import { BOARD_CHECKS } from "./rows-checks/board-checks.ts";
import { CLAIM_CHECKS, CLAIM_RULE_AND_FILE_CHECKS } from "./rows-checks/claim-checks.ts";
import { FILING_CHECKS } from "./rows-checks/filing-checks.ts";
import { OPERATION_CHECKS } from "./rows-checks/operations.ts";
import { HELPER_CHECKS } from "./rows-checks/pure-rules.ts";
import { ROW_AND_WINDOW_CHECKS } from "./rows-checks/row-and-window-checks.ts";
import { WAKE_CHECKS } from "./rows-checks/wake-checks.ts";
import { WORK_GATE_CHECKS } from "./rows-checks/work-gate-checks.ts";

/** In the order the suite runs them. */
export const ROWS_CHECKS: Readonly<Record<string, Conditional<Subject>>> = {
  ...OPERATION_CHECKS,
  ...ROW_AND_WINDOW_CHECKS,
  ...HELPER_CHECKS,
  ...ARMING_CHECKS,
  ...WORK_GATE_CHECKS,
  ...WAKE_CHECKS,
  ...CLAIM_CHECKS,
  ...FILING_CHECKS,
  ...CLAIM_RULE_AND_FILE_CHECKS,
  ...BOARD_CHECKS,
  ...ASYNC_CHECKS,
};
