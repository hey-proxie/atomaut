/** module: the check that a run's host file can be read, made before its workspace opens (HEY-258) */
import { accessSync, constants, statSync } from "node:fs";

import { attempt } from "../../lib/attempt.ts";
import { HOST_FILE_ENV } from "../jobserver/ticket-state-directory.ts";
import type { HostFileCheckPool } from "./host-file-check.types.ts";

/** Whether `path` is a file this process can read. */
export function isHostFileReadable(path: string): boolean {
  const found = attempt(() => isReadableFile(path));
  return found.ok && found.value;
}

const isReadableFile = (path: string): boolean => {
  accessSync(path, constants.R_OK);
  return statSync(path).isFile();
};
/**
 * Refuse the start of `what` when the host file of the pool `ctx` cannot be read: the run's `ATOMAUT_HOST` would name it, and the run would only find out at its first command that loads it. Said as any
 * refused start is. A pool given no read makes no check.
 * @param context the pool whose host file is checked
 */
export function refuseUnreadableHostFile(context: HostFileCheckPool, what: string): void {
  const { hostFile, deps } = context;
  if (hostFile === undefined || deps.hostFileReadable === undefined || deps.hostFileReadable(hostFile)) return;
  throw new Error(`${what}: not started: ${HOST_FILE_ENV} would name ${hostFile}, which cannot be read`);
}
