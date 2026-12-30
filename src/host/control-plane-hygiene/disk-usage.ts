/** What is on the disk: real folders and links, their sizes, the free space, and how a byte count is written. */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { homedir } from "node:os";

/** real | symlink | missing, for a path that is meant to hold either a real directory or a symlink to
 * one -- `node_modules` and `.venv` are both this shape across this repo's worktrees.
 * @param path the path to classify
 */
export function linkState(path: string) {
  if (!existsSync(path)) return "missing";
  return lstatSync(path).isSymbolicLink() ? "symlink" : "real";
}

export function du(path: string) {
  if (!existsSync(path)) return 0;
  return duKilobytes(path) * 1024;
}

function duKilobytes(path: string): number {
  try {
    const out = execFileSync("du", ["-sk", path], { encoding: "utf8" });
    return Number(out.split("\t", 1)[0]);
  } catch {
    return 0;
  }
}

export function diskFreeKbOf(): number {
  const diskFreeOut = execFileSync("df", ["-k", homedir()], { encoding: "utf8" }).trim().split("\n").pop() ?? "";
  return Number(diskFreeOut.trim().split(/\s+/, 4)[3]);
}

export function humanMb(bytes: number) {
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}
