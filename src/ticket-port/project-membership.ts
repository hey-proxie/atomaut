import { delegates, rows } from "../plugins/row-mode.ts";
export type { ReadGh } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

/**
 * The code host's rows carry both reads, and this file delegates to them so a caller's import does not change.
 */
export const { isIssueOnBoard, boardItemOf } = delegates("isIssueOnBoard", "boardItemOf");

/** How many project items a page of an issue's board membership holds. */
export const projectItemsPage = (): number => rows().projectItemsPage;
