/**
 * The in-memory git's index: what `add` stages, what `status` and `clean` read of a tree's files, and what a commit takes.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { realLocation } from "../lib/git/real-location.ts";
import type { Files, StagedPath } from "./claim-git-memory-index.test.support.types.ts";
import { filesAt, filesUnder, flagless, headSha, lines } from "./claim-git-memory-state.test.support.ts";
import type { State } from "./claim-git-memory-state.test.support.types.ts";

/** `add -A`, and `add <path>...`, which also resolves a path a stopped merge left. Takes `state`, `folder`, `commandArguments`. */
export function add(state: State, folder: string, commandArguments: string[]): string {
  const now = filesUnder(folder);
  const paths = commandArguments.includes("-A") ? [...new Set([...Object.keys(now), ...Object.keys(indexOf(state, folder))])].filter((path) => !isIgnoredNew(state, folder, path)) : flagless(commandArguments);
  for (const path of paths) stage(state, folder, { path, text: now[path] });
  return "";
}

/** What the index of `folder` holds: the files of its commit, with what was staged since over them. Takes `state`. */
export function indexOf(state: State, folder: string): Files {
  const index = { ...filesAt(state, headSha(state, folder)) };
  const staging = state.staged.get(realLocation(folder)) ?? [];
  for (const [path, text] of staging) {
    if (text === undefined) Reflect.deleteProperty(index, path);
    else index[path] = text;
  }
  return index;
}

export function stage(state: State, folder: string, { path, text }: StagedPath): void {
  const tree = realLocation(folder);
  const staged = state.staged.get(tree) ?? new Map<string, string | undefined>();
  state.staged.set(tree, staged.set(path, text));
  state.merging.get(tree)?.unmerged.delete(path);
}

const isIgnoredNew = (state: State, folder: string, path: string): boolean => excluded(state).includes(path) && !Object.hasOwn(indexOf(state, folder), path);

/** The lines of the clone's `info/exclude`. Takes `state`. */
export function excluded(state: State): string[] {
  const path = join(state.root, ".git", "info", "exclude");
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter((line) => line !== "") : [];
}

/** `status --porcelain [-z]`: the tracked files that changed, by name, then the untracked ones; `-z` ends each with NUL. Takes `state`, `folder`, `commandArguments`. */
export function status(state: State, folder: string, commandArguments: string[] = []): string {
  const entries = [...changed(state, folder), ...untrackedNames(state, folder).map((path) => `?? ${path}`)];
  return commandArguments.includes("-z") ? entries.map((entry) => `${entry}\0`).join("") : lines(entries);
}

function changed(state: State, folder: string): string[] {
  const [head, index, now] = [filesAt(state, headSha(state, folder)), indexOf(state, folder), filesUnder(folder)];
  const unmerged = state.merging.get(realLocation(folder))?.unmerged ?? new Set<string>();
  const paths = [...new Set([...Object.keys(head), ...Object.keys(index)])].toSorted(compareCodeUnits);
  const code = (path: string) => (unmerged.has(path) ? "UU" : `${letter(head[path], index[path])}${letter(index[path], now[path])}`);
  return paths.map((path) => ({ path, code: code(path) })).filter((entry) => entry.code !== "  ").map((entry) => `${entry.code} ${entry.path}`);
}

/** How a file went from `before` to `after`, as one letter of a porcelain line. */
function letter(before: string | undefined, after: string | undefined): string {
  if (before === after) return " ";
  if (before === undefined) return "A";
  return after === undefined ? "D" : "M";
}

/** The untracked files as git names them: a folder with nothing tracked in it is named alone. Takes `state`, `folder`. */
function untrackedNames(state: State, folder: string): string[] {
  const tracked = Object.keys(indexOf(state, folder));
  const untracked = Object.keys(filesUnder(folder)).filter((path) => !tracked.includes(path) && !excluded(state).includes(path));
  const nameOf = (path: string) => {
    const folders = path.split("/").slice(0, -1).map((_part, at) => `${path.split("/").slice(0, at + 1).join("/")}/`);
    return folders.find((name) => tracked.every((each) => !each.startsWith(name))) ?? path;
  };
  return [...new Set(untracked.map(nameOf))].toSorted(compareCodeUnits);
}

/** `clean -fdq`: the untracked files go. Takes `state`, `folder`. */
export function clean(state: State, folder: string): string {
  for (const name of untrackedNames(state, folder)) rmSync(join(folder, name), { recursive: true, force: true });
  return "";
}
