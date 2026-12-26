// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- writes spy programs and reads files in a test's own temporary directory
/**
 * What the tests of a command that must change nothing on the host share (HEY-20, HEY-29): a spy program that records its calls, and what a folder holds.
 * @module
 */
import { chmodSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A program that appends its name and arguments to `log` and exits 1, as a machine-wide program that is not running does.
 * @param path where the program is written
 * @param name the program it stands in for
 * @param log where each call is recorded
 */
export function writeSpy(path: string, name: string, log: string): void {
  writeFileSync(path, `#!/bin/sh\necho "${name} $*" >> "${log}"\nexit 1\n`);
  chmodSync(path, 0o755);
}

/**
 * Every file under `directory` with its text, by relative path: what a run left there.
 * @param directory the folder to read
 * @param prefix the path of `directory` below the folder the caller started from
 */
export function tree(directory: string, prefix = ""): Record<string, string> {
  return Object.fromEntries(readdirSync(directory, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory()
    ? Object.entries(tree(join(directory, entry.name), `${prefix}${entry.name}/`))
    : [[`${prefix}${entry.name}`, readFileSync(join(directory, entry.name), "utf8")]])));
}
