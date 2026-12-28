/**
 * Test support: a repository held in memory over a real folder of files, for the stand-ins of the git ports (`pin-git-memory.test.support.ts` and its like). It starts no program.
 * The folder is the working tree. A commit is the whole tree as plain data, `.git`-free, and `node_modules/` is ignored as the tests' repositories ignore it.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { present } from "../present.ts";
import type { Commit, Snapshot } from "./memory-repository.types.ts";

const IGNORED = new Set(["node_modules", ".git"]);

/**
 * Every file under `directory`, by its path from there.
 * @param directory the working tree
 * @param under the folder being read, from `directory`
 */
export function filesOfTree(directory: string, under = ""): Map<string, string> {
  const entries = readdirSync(join(directory, under), { withFileTypes: true }).filter((entry) => !IGNORED.has(entry.name));
  return new Map(entries.flatMap((entry) => {
    const path = under === "" ? entry.name : `${under}/${entry.name}`;
    return entry.isDirectory() ? [...filesOfTree(directory, path)] : [[path, readFileSync(join(directory, path), "utf8")] as [string, string]];
  }));
}

/** The paths that are not the same in `before` and `after`, sorted. */
export const differing = (before: Snapshot, after: Snapshot): string[] =>
  [...new Set([...before.keys(), ...after.keys()])].filter((path) => before.get(path) !== after.get(path)).toSorted((a, b) => (a < b ? -1 : Number(a > b)));

/** The branches, commits and `HEAD` of one repository whose working tree is the folder `dir`. */
export class MemoryRepository {
  readonly dir: string;
  readonly commits = new Map<string, Commit>();
  readonly refs = new Map<string, string>();
  private head = "main";

  constructor(directory: string) {
    this.dir = directory;
  }

  /** A new branch `name` at `from`, checked out: the working tree stays as it is when `from` is `HEAD`. */
  branch(name: string, from = "HEAD"): void {
    this.refs.set(name, this.resolve(from));
    this.checkout(name);
  }

  /** `HEAD` moves to the branch `name`, and the working tree to its files. Files no commit holds are left, as git leaves them. */
  checkout(name: string): void {
    const before = this.files("HEAD");
    const after = this.files(name);
    this.head = name;
    for (const path of differing(before, after)) this.put(path, after.get(path));
  }

  /** `HEAD` detached at the commit `rev` names, and the working tree made that commit's files. */
  detach(rev: string): void {
    const sha = this.resolve(rev);
    const after = present(this.commits.get(sha), "the fake commit named by the sha").files;
    const changes = differing(filesOfTree(this.dir), after);
    for (const path of changes) this.put(path, after.get(path));
    this.head = sha;
  }

  /** The file at `path` put back as `HEAD` holds it. */
  restore(path: string): void {
    this.put(path, this.files("HEAD").get(path));
  }

  /**
   * A repository over the folder `directory` with the same commits and branches, and nothing checked out.
   * @param directory the working tree of the clone
   */
  cloneTo(directory: string): MemoryRepository {
    const clone = new MemoryRepository(directory);
    for (const [sha, commit] of this.commits) clone.commits.set(sha, commit);
    for (const [name, sha] of this.refs) clone.refs.set(name, sha);
    return clone;
  }

  /** Merge the branch `name` into `HEAD` with a merge commit: each path takes the side that changed it. Two different changes to one path are a conflict, which this does not imitate. */
  merge(name: string): string {
    const theirs = this.resolve(name);
    const base = this.files(this.mergeBase("HEAD", theirs));
    const [ours, their] = [this.files("HEAD"), this.files(theirs)];
    for (const path of differing(base, their)) {
      if (ours.get(path) !== base.get(path) && ours.get(path) !== their.get(path)) throw new Error(`the stand-in cannot merge ${path}: both sides changed it`);
      this.put(path, their.get(path));
    }
    return this.commit(`merge ${name}`, [theirs]);
  }

  /** Commit the whole working tree on the branch `HEAD` is on, with `message`, and answer the new commit. `merged` holds the other parents of a merge. */
  commit(message: string, merged: readonly string[] = []): string {
    const parent = this.refs.get(this.head);
    const parents = parent === undefined ? [] : [parent, ...merged];
    const files = filesOfTree(this.dir);
    const sha = createHash("sha1").update(JSON.stringify([this.commits.size, parents, [...files]])).digest("hex");
    this.commits.set(sha, { sha, files, parents, message });
    this.refs.set(this.head, sha);
    return sha;
  }

  /** The commit `rev` names: a branch, `HEAD`, a sha, each with any `^1`, `^2` or `^{commit}`. Throws as git does when it names none. */
  resolve(rev: string): string {
    const [, name, parent] = /^(.*?)(?:\^([1-9]))?(?:\^\{commit\})?$/.exec(rev) ?? [];
    const known = name === "HEAD" ? this.head : name;
    const found = this.refs.get(known) ?? (this.commits.has(known) ? known : undefined);
    const sha = parent === undefined || found === undefined ? found : this.commits.get(found)?.parents[Number(parent) - 1];
    if (sha === undefined) throw new Error(`fatal: Needed a single revision: ${rev}`);
    return sha;
  }

  /** The files of the commit `rev` names. */
  files(rev: string): Snapshot {
    return present(this.commits.get(this.resolve(rev)), "the fake commit that the revision names").files;
  }

  /** The newest commit both `one` and `other` come from. */
  mergeBase(one: string, other: string): string {
    const theirs = this.ancestors(this.resolve(other));
    const ours = this.ancestors(this.resolve(one));
    const found = this.commits.keys().toArray().findLast((sha) => ours.has(sha) && theirs.has(sha));
    if (found === undefined) throw new Error(`no merge base of ${one} and ${other}`);
    return found;
  }

  /** `sha` and every commit it comes from. */
  ancestors(sha: string): Set<string> {
    const seen = new Set<string>();
    const queue = [sha];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      if (!seen.has(next)) queue.push(...present(this.commits.get(next), "the commit reached in the history walk").parents);
      seen.add(next);
    }
    return seen;
  }

  private put(path: string, text: string | undefined): void {
    const file = join(this.dir, path);
    if (text === undefined) return rmSync(file, { force: true });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
}
