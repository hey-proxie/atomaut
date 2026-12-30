/**
 * The code host's runner for the sweep's calls.
 * Imports are relative: the close job runs with no install or build.
 */

import { rows } from "../plugins/rows.ts";

/**
 * The code host's own runner for every call this file makes; each answer is trimmed, as the spawn this replaced trimmed it.
 * @param commandArguments the arguments of one gh call
 */
export const gh = (commandArguments: string[]) => rows().runnerWith({})(commandArguments).trim();
