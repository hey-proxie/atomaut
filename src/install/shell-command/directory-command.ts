/**
 * What the `<noun>:<verb> <dir>` commands that write what a run reads share (HEY-20, HEY-29): the one directory they take, how they write a file into it, and how they say it cannot be written.
 * @module
 */
import { rmSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";

import type { WriteTarget } from "./directory-command.types.ts";

/**
 * The one directory `argv` names, or null for no argument, a second one or a flag.
 * @param argv the command line after the command's name
 */
export function directoryOf(argv: string[]): string | null {
  try {
    const { positionals } = parseArgs({ args: argv, allowPositionals: true, strict: true, options: {} });
    return positionals.length === 1 ? positionals[0] : null;
  } catch {
    return null;
  }
}

/**
 * Writes `text` at `path`. What is there is replaced, and a link is replaced rather than written through.
 * @param path where the file goes
 * @param text what it holds
 */
export function replaceFile(path: string, text: string): void {
  rmSync(path, { force: true });
  writeFileSync(path, text, { flag: "wx" });
}

/**
 * Says through `out` why `command` cannot write into `dir` and returns null, when `error` is a file system error (a file where the directory should be, no permission); throws any other.
 * @param error what the write threw
 * @param target what could not be written
 * @param target.command the command that could not write
 * @param target.dir the directory it was given
 * @param out where the reason is said
 */
export function sayCannotWrite(error: unknown, { command, dir: directory }: WriteTarget, out: Pick<Console, "error">): null {
  if (typeof (error as NodeJS.ErrnoException).code !== "string") throw error;
  out.error(`${command}: cannot write into ${directory}: ${(error as Error).message}`);
  return null;
}
