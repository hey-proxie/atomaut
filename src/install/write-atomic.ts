// @ts-check
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import type { AtomicWrite } from "./write-atomic.types.ts";

/**
 * Write a file again in its own mode, and keep what it was beside it.
 * @param path the file
 * @param text its new contents
 * @param stamp what the copy is named by, the time when it is not given
 * @returns the copy's path
 */
export function replaceKeepingCopy(path: string, text: string, stamp: string = nameStamp()): string {
  const copy = `${path}.bak-${stamp}`;
  copyFileSync(path, copy);
  writeAtomic(path, text, statSync(path).mode & 0o777);
  return copy;
}

/**
 * The temporary name is random and opened with `wx`, so a file or a link planted at a guessable name in a shared directory is refused, not followed.
 * @param path the file to write, through a temporary file and a rename so it is never read half written
 * @param text the file's contents, as text or bytes
 * @param mode the file's mode, and the directory's when it has to be made is 700 for a private file and 755 otherwise
 */
export function writeAtomic(path: string, text: string | Uint8Array, mode: number) {
  mkdirSync(dirname(path), { recursive: true, mode: (mode & 0o077) === 0 ? 0o700 : 0o755 });
  const temporary = `${path}.${randomBytes(6).toString("hex")}.tmp`;
  writeThenRename(path, temporary, { text, mode });
}

function writeThenRename(path: string, temporary: string, { text, mode }: AtomicWrite): void {
  try {
    writeFileSync(temporary, text, { mode, flag: "wx" });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/** The time `at` as part of a file's name, which holds no `:` and no `.`. */
export const nameStamp = (at: Date = new Date()): string => at.toISOString().replaceAll(/[:.]/g, "-");
