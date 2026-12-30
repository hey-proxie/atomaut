import type { ClaimedRow, ClaimedRows } from "../../closes-mismatch-check/closes-mismatch-check-program.ts";
import type { CodeRepository } from "../../project/project-config.types.ts";
import type { CommandRead } from "../index.types.ts";
import type { PrintLine } from "../region-and-claim-checks.types.ts";

/** Lists the rows claimed on a branch in a repository, or null when they cannot be read. */
export type ClaimedRowsReader = (prRepository: string) => ClaimedRow[] | ClaimedRows | null;

/** The seams of the claimed-row step, as {@link claimedRowStep} takes them. */
export type ClaimedRowStepDependencies = { git?: CommandRead; code?: readonly CodeRepository[]; claimedRows?: ClaimedRowsReader; out: PrintLine; err: PrintLine; };

/** The two output lines a step prints to. */
export type ReportLines = { out: PrintLine; err: PrintLine; };
