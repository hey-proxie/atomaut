/**
 * The readings a claim's stall check takes from outside the process: when herdr last started, whether a pane was interrupted or thrashed, the deliveries a restart
 * killed, and whether a path exists or was last changed when.
 */
import { existsSync, statSync } from "node:fs";
import type { SystemctlRun } from "./pane-and-restart-reads.types.ts";

/**
 * When `herdr.service` last STARTED, as epoch ms -- or `null` for anything that is not a time (the unit is not active, the
 * property is empty, `systemctl` would not answer). It answers only for the LATEST start; what is done for an earlier one
 * is `RESTART_STATE_FILE`, which keeps the last restart already acted on.
 *
 * `--timestamp=utc` because the default prints the host's zone as an abbreviation (`BST`) that no parser here can read.
 * @param run `systemctl`'s stdout
 * @returns
 */
export function readHerdrRestart(run: SystemctlRun): number | null {
  try {
    return herdrRestartIn(run(["--user", "show", "herdr.service", "-p", "ActiveEnterTimestamp", "--timestamp=utc"]));
  } catch {
    return null;
  }
}

function herdrRestartIn(out: string): number | null {
  const activeEnterMatch = /^ActiveEnterTimestamp=\w{3} (\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) UTC$/m.exec(out);
  return activeEnterMatch === null ? null : Date.UTC(+activeEnterMatch[1], +activeEnterMatch[2] - 1, +activeEnterMatch[3], +activeEnterMatch[4], +activeEnterMatch[5], +activeEnterMatch[6]);
}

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
