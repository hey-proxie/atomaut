/**
 * The write that closes a row on a worker's own reading. The operation lives in the GitHub plugin behind the code host's `rows`;
 * this file is core's delegate, so a caller's import does not change.
 */
import { delegate } from "../plugins/rows.ts";

export const closeRowWithComment = delegate("closeRowWithComment");
