/**
 * The line a failed program run is said as: the first line of what it printed, or its exit status when it printed nothing.
 */
import type { RunResult } from "../service.ts";

export const firstLine = (result: RunResult) => (result.stderr || result.stdout).trim().split("\n", 1)[0] || `exit ${result.status}`;
