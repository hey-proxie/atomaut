/**
 * What one repository of the in-memory git holds (`claim-git-memory.test.support.ts`), and how a name in it is read: commits, refs, and each tree's files.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { realLocation } from "../lib/git/real-location.ts";
import { present } from "../lib/present.ts";
import type { Commit, Head, Identity, State } from "./claim-git-memory-state.test.support.types.ts";

export const FIXTURE: Identity = { name: "fixture", email: "fixture@example.invalid" };

const commitCount = { made: 0 };

export const lines = (items: string[]) => items.map((item) => `${item}\n`).join("");

export const failed = (status: number, message: string) => Object.assign(new Error(message), { status });

export const flagless = (commandArguments: string[]) => commandArguments.filter((argument) => !argument.startsWith("-"));

export function newState(root: string, files: Record<string, string>): State {
  const state: State = {
    root, commits: new Map(), branches: new Map(), origin: new Map(), tracking: new Map(), trees: new Map(), refs: new Map(), fetched: new Map(), merging: new Map(), staged: new Map(),
    defaultBranch: "main", clonedDefault: "main", url: `${root}-origin.git`, identity: FIXTURE, refusal: null, lost: false,
  };
  writeFiles(root, files);
  const sha = newCommit(state, { parents: [], files, message: "one", by: FIXTURE });
  for (const held of [state.branches, state.origin, state.tracking]) held.set("main", sha);
  state.trees.set(realLocation(root), { branch: "main" });
  return state;
}

export function newCommit(state: State, made: Pick<Commit, "parents" | "files" | "message" | "by">): string {
  commitCount.made += 1;
  const sha = createHash("sha1").update(`${commitCount.made}`).digest("hex");
  state.commits.set(sha, { ...made, sha, files: { ...made.files }, time: Math.floor(Date.now() / 1000) });
  return sha;
}

export function branchOf(state: State, folder: string): string | undefined {
  const head = headOf(state, folder);
  return "branch" in head ? head.branch : undefined;
}

export function headOf(state: State, folder: string): Head {
  const head = state.trees.get(realLocation(folder));
  if (head === undefined) throw failed(128, `fatal: not a git repository: ${folder}`);
  return head;
}

/** Puts what `folder` is on at `sha`: its branch, or its detached HEAD. Takes `state`. */
export function moveHead(state: State, folder: string, sha: string): void {
  const head = headOf(state, folder);
  if ("sha" in head) state.trees.set(realLocation(folder), { sha });
  else state.branches.set(head.branch, sha);
}

export const filesAt = (state: State, sha: string): Record<string, string> => present(state.commits.get(sha), "the commit of the given sha").files;

export function commitAt(state: State, folder: string, ref: string): string {
  const sha = lookUp(state, folder, ref);
  if (sha === undefined) throw failed(128, `fatal: Not a valid object name ${ref}`);
  return sha;
}

/** The commit `ref` stands for in `folder` of `state`, or `undefined`: a name of {@link named}, with `^{commit}` or `^<parent>` after it. */
export function lookUp(state: State, folder: string, ref: string): string | undefined {
  const [, name, parent] = present(/^(.*?)(?:\^(\d|\{commit\}))?$/.exec(ref), "the name and parent parsed from the ref");
  const sha = named(state, folder, name);
  if (parent === undefined || parent === "{commit}" || sha === undefined) return sha;
  return present(state.commits.get(sha), "the commit of the given sha").parents[Number(parent) - 1];
}

/** `HEAD`, `FETCH_HEAD`, `origin/<branch>`, a ref, `refs/heads/<branch>`, a branch, a tag, or a commit by its name or by the first seven characters of it or more. Takes `state`, `folder`, `ref`. */
function named(state: State, folder: string, ref: string): string | undefined {
  if (ref === "HEAD") return headSha(state, folder);
  if (ref === "FETCH_HEAD") return state.fetched.get(realLocation(folder));
  if (ref.startsWith("origin/")) return state.tracking.get(ref.slice("origin/".length));
  return state.refs.get(ref) ?? state.branches.get(ref.replace(/^refs\/heads\//, "")) ?? state.refs.get(`refs/tags/${ref}`) ?? commitNamed(state, ref);
}

export function headSha(state: State, folder: string): string {
  const head = headOf(state, folder);
  return "sha" in head ? head.sha : present(state.branches.get(head.branch), "the commit sha of the head branch");
}

function commitNamed(state: State, ref: string): string | undefined {
  if (!/^[0-9a-f]{7,40}$/.test(ref)) return undefined;
  const found = state.commits.keys().filter((sha) => sha.startsWith(ref)).toArray();
  return found.length === 1 ? found[0] : undefined;
}

/** Every commit of `state` reachable from `sha`, itself included, nearest first. */
export function history(state: State, sha: string): Set<string> {
  const seen = new Set([sha]);
  let nearest = [sha];
  while (nearest.length > 0) nearest = newlySeen(state, seen, nearest);
  return seen;
}

/**
 * The parents of the `nearest` commits that `seen` does not hold yet: they are added to `seen`, and given back nearest first. Takes `state`, `seen`, `nearest`.
 */
function newlySeen(state: State, seen: Set<string>, nearest: string[]): string[] {
  const next: string[] = [];
  const parents = nearest.flatMap((at) => present(state.commits.get(at), "the commit with the given sha").parents);
  for (const parent of parents) if (!seen.has(parent)) { seen.add(parent); next.push(parent); }
  return next;
}

/** The files `folder` holds, named from `root`, leaving out what git ignores in these repositories. */
export function filesUnder(root: string, folder = root): Record<string, string> {
  if (!existsSync(folder)) return {};
  return Object.assign({}, ...readdirSync(folder, { withFileTypes: true }).map((entry) => {
    const path = join(folder, entry.name);
    if (entry.name === "node_modules" || entry.name === ".git") return {};
    return entry.isDirectory() ? filesUnder(root, path) : { [relative(root, path)]: readFileSync(path, "utf8") };
  }));
}

export function writeFiles(folder: string, files: Record<string, string>): void {
  mkdirSync(folder, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), text);
  }
}

/** Puts `folder` on `head`: what the commit before held and this one lacks goes, and what this one holds is written. Takes `state`. */
export function checkOut(state: State, folder: string, head: Head): void {
  const tree = realLocation(folder);
  const before = state.trees.has(tree) ? filesAt(state, headSha(state, tree)) : {};
  state.trees.set(tree, head);
  for (const path of Object.keys(before)) rmSync(join(folder, path), { force: true });
  writeFiles(folder, filesAt(state, headSha(state, tree)));
}
