/**
 * What a list that only shrinks may gain: nothing, except that an entry of a moved file takes the file's new path. A move is what git's own rename detection names between the base and the
 * checkout, or, where git names none (the file changed too much), a path with the same basename and the same number as an entry whose file is gone.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import type { Entries, ListChange } from "./moved-entries-fixture.types.ts";

/** The entries of a list that is the paths `files` alone. */
export const entriesOf = (files: readonly string[]): Entries => Object.fromEntries(files.map((file) => [file, 0]));

/**
 * The files git saw renamed between `ref` and the checkout at `repository`, as new path to old path.
 * @param repository the checkout whose change is judged
 * @param ref the commit the change merges into
 */
export function renamedSince(repository: string, ref: string): Map<string, string> {
  const commandArguments = ["-C", repository, "diff", "--name-status", "--find-renames", "--diff-filter=R", "-z", ref, "--"];
  const words = execFileSync("git", commandArguments, { encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] }).split("\0").filter(Boolean);
  return new Map(words.flatMap((word, at) => (at % 3 === 0 ? [[words[at + 2]!, words[at + 1]!] as const] : [])));
}

/**
 * The paths of `current` that the change may not list: new or raised, and not the new path of one moved entry. Each earlier entry answers for one path at most.
 * @param change the list before and after, and what moved
 */
export function grownEntries(change: ListChange): string[] {
  const free = new Set(Object.keys(change.earlier).filter((path) => !Object.hasOwn(change.current, path)));
  return Object.keys(change.current).filter((path) => {
    if (Object.hasOwn(change.earlier, path)) return !(change.current[path]! <= change.earlier[path]!);
    const origin = originOf(path, free, change);
    if (origin !== undefined) free.delete(origin);
    return origin === undefined;
  });
}

/**
 * The entry `path` is the moved form of, among those of `free`.
 * @param path a path the list gained
 * @param free the earlier entries that left the list and no path has taken yet
 * @param change the list before and after, and what moved
 */
function originOf(path: string, free: ReadonlySet<string>, change: ListChange): string | undefined {
  const { earlier, current, repo, renamed } = change;
  const named = renamed?.get(path);
  if (named !== undefined && free.has(named)) return current[path]! <= earlier[named]! ? named : undefined;
  return [...free].find((old) => basename(old) === basename(path) && earlier[old] === current[path] && !existsSync(join(repo, old)));
}
