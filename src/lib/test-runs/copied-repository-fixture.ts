/**
 * library: a test repository built once in a test file, and handed to each test as a folder copy of its own
 *
 * Copying a folder starts no program, where building the same repository starts `git` once per step. A linked worktree, a remote and a symlink hold absolute paths, which in a copy would still
 * name the folder it was copied from, so every file and link that names it is rewritten. Everything the setup makes has to be inside the folder it is given.
 */
import { cpSync, existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory, temporaryDirectoryForFile } from "../temporary-fixture.ts";
import type { BuildRepository, CopyOfRepository, Move, Template } from "./copied-repository-fixture.types.ts";

/**
 * Returns a function that gives the caller a copy of what `build` makes: `build` runs on the first call, and every call copies its folder. The copy is removed after the test, the original after the file.
 * A copy's value is `build`'s own, with every path under the original folder replaced by the same path under the copy.
 * @param prefix the prefix of the temporary folders' names; a call may name its copy with another
 * @param build makes the repository, or several side by side, inside `root`, and returns what a test needs to name them
 */
export function copiedRepository<T>(prefix: string, build: BuildRepository<T>): CopyOfRepository<T> {
  let template: Template<T> | undefined;
  return (copyPrefix = prefix) => {
    if (template === undefined || !existsSync(template.root)) template = makeTemplate(prefix, build);
    return copyOf(template, copyPrefix);
  };
}

function makeTemplate<T>(prefix: string, build: BuildRepository<T>): Template<T> {
  const root = realpathSync(temporaryDirectoryForFile(`${prefix}template-`));
  return { root, built: build(root) };
}

function copyOf<T>({ root, built }: Template<T>, prefix: string): T {
  const copy = realpathSync(temporaryDirectory(prefix));
  cpSync(root, copy, { recursive: true, verbatimSymlinks: true });
  const move = { from: root, to: copy };
  repoint(copy, move);
  return moved(built, move) as T;
}

function repoint(directory: string, move: Move): void {
  const entries = readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) repoint(path, move);
    else if (entry.isSymbolicLink()) repointLink(path, move);
    else repointFile(path, move);
  }
}

function repointLink(path: string, { from, to }: Move): void {
  const target = readlinkSync(path);
  if (!target.startsWith(from)) return;
  rmSync(path);
  symlinkSync(target.replace(from, () => to), path);
}

function repointFile(path: string, { from, to }: Move): void {
  const content = readFileSync(path);
  if (content.includes(from)) writeFileSync(path, content.toString("utf8").replaceAll(from, () => to));
}

function moved(value: unknown, move: Move): unknown {
  if (typeof value === "string") return value.replaceAll(move.from, () => move.to);
  if (Array.isArray(value)) return value.map((each) => moved(each, move));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, each]) => [key, moved(each, move)]));
}
