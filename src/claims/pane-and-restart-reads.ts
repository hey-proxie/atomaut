/**
 * The readings a claim's stall check takes from outside the process: when herdr last started, whether a pane was interrupted or thrashed, the deliveries a restart
 * killed, and whether a path exists or was last changed when.
 */
import { statSync } from "node:fs";

import { thrownFields } from "../lib/thrown.ts";

/** @param path @returns {number | null} the mtime in ms, `null` for a path that is gone */
export function statMtime(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch (error) {
    if (thrownFields(error).code === "ENOENT" || thrownFields(error).code === "ENOTDIR") return null;
    throw error;
  }
}
