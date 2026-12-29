// @ts-check
import type { CheckHead } from "../../board-view/view-types-and-filters.ts";
import type { HeadedWatch } from "../pool-checks.types.ts";
import type { ForeignRedsRead } from "../pool-foreign-checks.types.ts";

/** A watch of the red logs, with the foreign reds read and the held record it is answered from. */
export type LogsRead = HeadedWatch & { reds: ForeignRedsRead; heldRecord: CheckHead | undefined; why?: string };
