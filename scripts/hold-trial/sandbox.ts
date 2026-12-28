/**
 * The sandbox the trial runs in: the root read-only, the trial's folder the one writable mount, no network, a process list of its own, and nothing where the live board keeps its state, its keys and its sockets.
 * A trial board once tried to delete this host's real run folders, and only the read-only mount stopped it: without the sandbox the trial refuses to start.
 */
import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";

import type { Trial } from "./hold-trial.types.ts";

const HIDDEN = [".atomaut", ".ssh", ".cache/atomaut", ".cache/a11ign", ".local/state/atomaut", ".config", ".claude"];

/**
 * The arguments of `bwrap` for `trial`, up to the command.
 * @param trial the run to sandbox
 * @param trial.tree the checkout under trial
 * @param trial.work the trial's folder, the one writable mount
 * @param checkout the checkout the trial's own files are read from
 */
export function sandboxArguments({ tree, work }: Trial, checkout: string): string[] {
  const hidden = [...HIDDEN.map((name) => join(homedir(), name)), "/run", "/tmp"].filter((path) => existsSync(path));
  const read = [checkout, tree].flatMap((root) => [root, join(root, "node_modules")]).filter((path) => existsSync(path)).map((path) => realpathSync(path));
  return ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", ...hidden.flatMap((path) => ["--tmpfs", path]),
    ...read.flatMap((path) => ["--ro-bind", path, path]), "--bind", work, work, "--unshare-net", "--unshare-pid", "--die-with-parent", "--clearenv",
    "--setenv", "PATH", process.env.PATH ?? "", "--setenv", "HOME", join(work, "home"), "--setenv", "A11Y_PRIVATE_TMP_BASE", join(work, "private-tmp"), "--setenv", "HOLD_TRIAL_SANDBOX", "1"];
}

/**
 * Throws unless this process is inside the sandbox: it was told so, it has no network but the loopback, and it cannot write the checkout.
 * @param checkout the checkout the trial's own files are read from
 */
export function requireSandbox(checkout: string): void {
  const isCutOff = Object.keys(networkInterfaces()).every((name) => name === "lo");
  if (!isCutOff || process.env.HOLD_TRIAL_SANDBOX !== "1" || isWritable(checkout)) throw new Error("the hold trial runs only inside its bwrap sandbox, and this is not one");
}

function isWritable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
