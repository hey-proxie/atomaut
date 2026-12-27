/**
 * The readings a claim's stall check takes from outside the process: when herdr last started, whether a pane was interrupted or thrashed, the deliveries a restart
 * killed, and whether a path exists or was last changed when.
 */
import { existsSync, statSync } from "node:fs";

/** @param path @returns {number | null} the mtime in ms, `null` for a path that is gone */
export function statMtime(path: string): number | null {
  try {
    return statSync(path).mtimeMs;
  } catch (error) {
    if ((error as any)?.code === "ENOENT" || (error as any)?.code === "ENOTDIR") return null;
    throw error;
  }
}

/** @param path @returns {boolean} */
export const doesPathExist = (path: string): boolean => existsSync(path);
