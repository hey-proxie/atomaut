/**
 * Test support: `PinGit` answered from a `MemoryRepository`, with no program started. A folder outside the repository is no repository. `pin-git.e2e.test.ts` runs one list of cases against this and git.
 */
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { differing, filesOfTree, type MemoryRepository, type Snapshot } from "./memory-repository.test.support.ts";
import type { ChangedPath, PinGit } from "./pin-git.ts";

export function memoryPinGit(repository: MemoryRepository): PinGit {
  const inside = (dir: string): MemoryRepository => insideOf(repository, dir);
  return {
    topLevelOf: (dir) => realpathSync(inside(dir).dir),
    mergeBaseWithOriginMain: (repository_) => inside(repository_).mergeBase("HEAD", "origin/main"),
    commitOf: (repository_, ref) => inside(repository_).resolve(ref),
    changedPaths: (repository_, ref) => changedPaths(inside(repository_), ref),
    untracked: (repository_) => [...filesOfTree(inside(repository_).dir).keys()].filter((path) => !inside(repository_).files("HEAD").has(path)).sort(),
    extract: (into, { repo, ref, paths }) => extract(inside(repo), { into, ref, paths }),
  };
}

/** `repository` when `dir` is inside it; throws as git does otherwise. */
function insideOf(repository: MemoryRepository, dir: string): MemoryRepository {
  const [top, at] = [realpathSync(repository.dir), realpathSync(dir)];
  if (at !== top && !at.startsWith(`${top}${sep}`)) throw new Error("fatal: not a git repository (or any of the parent directories): .git");
  return repository;
}

/** What `git diff <ref>` names in `repository`: the paths git tracks, by how the live tree differs from `ref`. A file it does not track is not there. */
function changedPaths(repository: MemoryRepository, ref: string): ChangedPath[] {
  const [before, head, live] = [repository.files(ref), repository.files("HEAD"), filesOfTree(repository.dir)];
  const after = new Map([...live].filter(([path]) => head.has(path) || before.has(path)));
  return differing(before, after).map((path) => ({ status: statusOf(path, { before, after }), path }));
}

function statusOf(path: string, { before, after }: { before: Snapshot; after: Snapshot }): string {
  if (!before.has(path)) return "A";
  return after.has(path) ? "M" : "D";
}

function extract(repository: MemoryRepository, { into, ref, paths }: { into: string; ref: string; paths: string[] }): void {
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
