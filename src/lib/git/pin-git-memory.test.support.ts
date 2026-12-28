/**
 * Test support: `PinGit` answered from a `MemoryRepository`, with no program started. A folder outside the repository is no repository. `pin-git.e2e.test.ts` runs one list of cases against this and git.
 */
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";

import { differing, filesOfTree, type MemoryRepository } from "./memory-repository.test.support.ts";
import type { ChangedPath, PinGit } from "./pin-git.types.ts";
import type { ExtractRequest, SnapshotPair } from "./pin-git-memory.types.ts";

export function memoryPinGit(memory: MemoryRepository): PinGit {
  const inside = (directory: string): MemoryRepository => insideOf(memory, directory);
  return {
    topLevelOf: (directory) => realpathSync(inside(directory).dir),
    mergeBaseWithOriginMain: (repository) => inside(repository).mergeBase("HEAD", "origin/main"),
    commitOf: (repository, ref) => inside(repository).resolve(ref),
    changedPaths: (repository, ref) => changedPaths(inside(repository), ref),
    untracked: (repository) => filesOfTree(inside(repository).dir).keys().filter((path) => !inside(repository).files("HEAD").has(path)).toArray().toSorted((a, b) => (a < b ? -1 : Number(a > b))),
    extract: (into, { repo, ref, paths }) => extract(inside(repo), { into, ref, paths }),
  };
}

/** `repository` when `directory` is inside it; throws as git does otherwise. */
function insideOf(repository: MemoryRepository, directory: string): MemoryRepository {
  const [top, at] = [realpathSync(repository.dir), realpathSync(directory)];
  if (at !== top && !at.startsWith(`${top}${sep}`)) throw new Error("fatal: not a git repository (or any of the parent directories): .git");
  return repository;
}

/** What `git diff <ref>` names in `repository`: the paths git tracks, by how the live tree differs from `ref`. A file it does not track is not there. */
function changedPaths(repository: MemoryRepository, ref: string): ChangedPath[] {
  const [before, head, live] = [repository.files(ref), repository.files("HEAD"), filesOfTree(repository.dir)];
  const after = new Map([...live].filter(([path]) => head.has(path) || before.has(path)));
  return differing(before, after).map((path) => ({ status: statusOf(path, { before, after }), path }));
}

function statusOf(path: string, { before, after }: SnapshotPair): string {
  if (!before.has(path)) return "A";
  return after.has(path) ? "M" : "D";
}

function extract(repository: MemoryRepository, { into, ref, paths }: ExtractRequest): void {
  const held = [...repository.files(ref)];
  for (const wanted of paths) writeEach(into, under(held, wanted));
}

/** The files of `held` that are `wanted` or inside it; a path that names none throws, as `git archive` does. */
function under(held: [string, string][], wanted: string): [string, string][] {
  const found = held.filter(([path]) => path === wanted || path.startsWith(`${wanted}/`));
  if (found.length === 0) throw new Error(`fatal: pathspec '${wanted}' did not match any files`);
  return found;
}

function writeEach(into: string, files: [string, string][]): void {
  for (const [path, text] of files) write(join(into, path), text);
}

function write(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}
