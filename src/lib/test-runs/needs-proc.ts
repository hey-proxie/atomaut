import { existsSync } from "node:fs";

/**
 * The `skip` option of a test that reads the live `/proc`, itself or through a helper: `false` where this machine has one, the reason where it has none, as a Mac has none (HEY-596). Such a test starts nothing
 * there, so it leaves nothing.
 * `path` is the file looked for.
 */
export function needsProc(path = "/proc/self/stat"): false | string {
  return existsSync(path) ? false : "it needs /proc, which this machine does not have";
}
