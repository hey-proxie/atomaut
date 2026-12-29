/**
 * The `gh` runner a snapshot read is made with unless the caller gives one.
 */

import type { RowsRun } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";
import { rows } from "../plugins/rows.ts";

export const defaultRun: RowsRun = (commandArguments) => rows().runnerWith({})(commandArguments);
