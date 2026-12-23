/**
 * The one atomic file write the host's installs share: a temp file in the same directory, then a rename over the target.
 */
import { chmodSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/**
 * One file, ATOMICALLY: a temp file in the same directory, then a rename. `hostIdentityInstall` and `rerenderGhWrapper` write through this one, so there is one definition of "installed".
 * @param options what is written, and the file system calls that write it
 * @param options.target the file to replace
 * @param options.mode the file mode set on the new copy
 * @param options.text the text the file holds
 * @param options.mkdir creates the directory the file is in
 * @param options.write writes the temp file
 * @param options.chmod sets the mode on the temp file
 * @param options.rename moves the temp file over the target
 */
export function writeOwnedFile({ target, mode, text, mkdir, write, chmod, rename }: { target: string; mode: number; text: string;
    mkdir: typeof mkdirSync; write: typeof writeFileSync; chmod: typeof chmodSync; rename: typeof renameSync; }): void {
  mkdir(dirname(target), { recursive: true });
  const temp = `${target}.installing`;
  write(temp, text);
  chmod(temp, mode);
  rename(temp, target);
}
