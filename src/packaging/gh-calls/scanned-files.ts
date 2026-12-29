/** Which files of a tree the call inventory reads: its source files and its shell scripts. */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { byText } from "../../lib/text/by-text.ts";
import type { FileFilter } from "./gh-call-inventory.types.ts";

/** Directories the scan does not enter. `fixtures` is test data, not a call the product makes, and one fixture spawns `gh` on purpose, so a port is not cut against it. */
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(["node_modules", "fixtures"]);

const TEST_FILE = /\.test\.(?:ts|mjs)$/;

export const SOURCE_FILE = /\.(?:ts|mjs)$/;

/**
 * The directories whose source files the scan reads: the tool's source, the scripts it is checked with, and the bundled plugins.
 * Widened by A11-160, which moves every call into `plugins/github`, so the rule that no file outside it calls `gh` sees every file that could.
 */
const SOURCE_DIRECTORIES = ["src", "scripts", "plugins"] as const;

/** The directories whose shell scripts the scan reads: the host's programs, the source's scripts, and the plugins'. */
const SHELL_DIRECTORIES = ["host", "src", "plugins"] as const;

/** A first line that names a shell: `#!/bin/sh`, `#!/usr/bin/env bash`. */
const SHELL_SHEBANG = /^#!.*\b(?:ba|z|da)?sh\b/;

/**
 * Every non-test source file under `root`'s `src/`, `scripts/` and `plugins/`, as paths from `root` with forward slashes, sorted so the output does not depend on the directory order.
 *
 * @param root the tree to walk
 */
export function sourceFiles(root: string): string[] {
  return filesUnder(root, SOURCE_DIRECTORIES, (_path, name) => SOURCE_FILE.test(name) && !TEST_FILE.test(name));
}

/**
 * The files under the directories `root` has among `directories`, as paths from `root` with forward slashes, that `wanted` accepts, sorted so the output does not depend on the directory order.
 *
 * @param root the tree to walk
 * @param directories the top-level directories to walk, when `root` has them
 * @param isWanted whether a file is kept, given its path and its name
 */
function filesUnder(root: string, directories: readonly string[], isWanted: FileFilter): string[] {
  const found: string[] = [];
  for (const directory of directories) if (existsSync(join(root, directory))) found.push(...walkUnder(root, join(root, directory), isWanted));
  return found.toSorted(byText);
}

/**
 * The files under `directory` that `isWanted` accepts, as paths from `root`, skipping the directories the scan does not enter.
 *
 * @param root the tree the paths are relative to
 * @param directory the directory to walk
 * @param isWanted whether a file is kept, given its path and its name
 * @returns the kept paths, in the order the walk finds them
 */
function walkUnder(root: string, directory: string, isWanted: FileFilter): string[] {
  const found: string[] = [];
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (!entry.isDirectory() && isWanted(path, entry.name)) found.push(relative(root, path).split(sep).join("/"));
    else if (entry.isDirectory() && !SKIPPED_DIRECTORIES.has(entry.name)) found.push(...walkUnder(root, path, isWanted));
  }
  return found;
}

/**
 * Every shell script under `root`'s `host/`, `src/` and `plugins/`, as paths from `root` with forward slashes, sorted.
 *
 * @param root the tree to walk
 */
export function shellFiles(root: string): string[] {
  return filesUnder(root, SHELL_DIRECTORIES, isShellScript);
}

/**
 * Whether the file at `path` is a shell script: a `.sh` file, or one whose first line is a shell's shebang.
 *
 * @param path the file's path
 * @param name the file's name, without its directory
 */
function isShellScript(path: string, name: string): boolean {
  if (name.endsWith(".sh")) return true;
  if (name.includes(".")) return false;
  const [first = ""] = readFileSync(path, "utf8").split("\n", 1);
  return SHELL_SHEBANG.test(first);
}
