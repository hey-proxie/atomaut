// @ts-check
/** A file replaced whole, its backup first, so a failure at any step leaves the old file as it was. */
import type { FileSystem } from "../settings-edit.types.ts";
import type { Replacement } from "./replace-file.types.ts";

/**
 * Replace a file whole: copy the current file to its backup, then write the new text beside it and rename it over the file. The backup goes through a temporary name, so `.bak` is never half a copy, and the new text is flushed and renamed over the file in one step, so a failure at any step leaves the old file as it was.
 * @param fs the file operations to write with
 * @param path the file to replace
 * @param text the new text of the file
 */
export function replaceWhole(fs: FileSystem, path: string, text: string): string {
  const mode = fs.mode(path);
  const backup = `${path}.bak`;
  backUp(fs, path, mode);
  writeReplacement({ fs, path, text, mode });
  return backup;
}

function backUp(fs: FileSystem, path: string, mode: number): void {
  try {
    stageBackup(fs, path, mode);
  } catch (error) {
    fs.remove(`${path}.bak.next`);
    throw error;
  }
}

function stageBackup(fs: FileSystem, path: string, mode: number): void {
  fs.copyFile(path, `${path}.bak.next`);
  fs.chmod(`${path}.bak.next`, mode);
  fs.rename(`${path}.bak.next`, `${path}.bak`);
}

function writeReplacement(replacement: Replacement): void {
  const { fs, path, text, mode } = replacement;
  const temporary = `${path}.next`;
  try {
    writeFlushed({ fs, path: temporary, text, mode });
    fs.rename(temporary, path);
  } catch (error) {
    fs.remove(temporary);
    throw error;
  }
}

function writeFlushed(replacement: Replacement): void {
  const { fs, path, text, mode } = replacement;
  fs.writeFile(path, text, mode);
  fs.fsync(path);
}
