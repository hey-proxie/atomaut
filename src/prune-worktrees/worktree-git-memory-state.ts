/**
 * TEST SUPPORT: the plain data of the in-memory `WorktreeGit`, and what its reads and acts share.
 */
import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { MemoryCommit, MemoryState, MemoryTree } from "./index.types.ts";

export const MAIN = "refs/remotes/origin/main";

export const BASE_FILES = { ".gitignore": "node_modules\n.a11y-owner\n", "app.txt": "one\n" };





export const digest = (text: string): string => createHash("sha1").update(text).digest("hex");

/** Keeps `commit` in `state` under a sha of its own, which it returns. */
export function commitIn(state: MemoryState, commit: MemoryCommit): string {
  const sha = digest(`commit ${state.commits.size}`);
  state.commits.set(sha, commit);
  return sha;
}

export const filesAt = (state: MemoryState, commit = ""): Record<string, string> => state.commits.get(commit)?.files ?? {};

export const headOf = (state: MemoryState, tree: MemoryTree): string | undefined => (tree.branch === null ? tree.detachedAt : state.refs.get(`refs/heads/${tree.branch}`));

/** The commit `ref` names in `state`; a name that is no ref throws. */
export function refSha(state: MemoryState, ref: string): string {
  const sha = state.refs.get(ref);
  if (sha === undefined) throw new Error(`fatal: ${ref} does not resolve`);
  return sha;
}

/** Whether git finds no worktree of `state` at `tree`'s path: its `.git` file is not there to be read. */
export const isUnlinked = (state: MemoryState, tree: MemoryTree): boolean => tree.path !== state.root && !existsSync(join(tree.path, ".git"));

/** The tree of `state` at `path` whose folder can be asked, as git run inside it would be; `undefined` for any other path. */
export const standingTree = (state: MemoryState, path: string): MemoryTree | undefined => (existsSync(path) ? state.trees.get(path) : undefined);

export function treeAt(state: MemoryState, path: string): MemoryTree {
  const tree = state.trees.get(path);
  if (tree === undefined) throw new Error(`fatal: '${path}' is not a working tree`);
  return tree;
}

/** Whether the ignore rules of `state` match `path`: its first folder is one of the ignored names. */
export const isIgnoredByRules = (state: MemoryState, path: string): boolean => state.ignored.has(path.split("/", 1)[0]);

/** Git was active in `tree` now: the files of its private git directory move. */
export function touch(tree: MemoryTree): void {
  for (const file of ["index", "HEAD", join("logs", "HEAD")]) writeFileSync(join(tree.gitDir, file), "");
}

/** `commit` and every commit of `state` reachable from it. */
export function ancestorsOf(state: MemoryState, commit: string): Set<string> {
  const seen = new Set<string>();
  const next = [commit];
  for (let sha = next.pop(); sha !== undefined; sha = next.pop()) {
    if (!seen.has(sha)) next.push(...(state.commits.get(sha)?.parents ?? []));
    seen.add(sha);
  }
  return seen;
}

/** The files the HEAD of `tree` holds in `state`, with its tracked changes laid over them: what a stash of it would commit. */
export function trackedFiles(state: MemoryState, tree: MemoryTree): Record<string, string> {
  const changed = [...tree.changes].filter(([, change]) => !change.untracked).map(([file, { content }]): [string, string] => [file, content]);
  return { ...filesAt(state, headOf(state, tree)), ...Object.fromEntries(changed) };
}

export const treeObject = (files: Record<string, string>): string => digest(JSON.stringify(Object.entries(files).toSorted(([a], [b]) => a.localeCompare(b))));
