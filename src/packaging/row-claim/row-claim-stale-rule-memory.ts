import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import type { MemoryCommit, MemoryRepositoryState, RuleRepository } from "./row-claim-stale-rule-memory.types.ts";

const made = { count: 0 };

/**
 * THE IN-MEMORY REPOSITORY THE STALE-RULE GUARD IS UNIT-TESTED OVER: commits, `HEAD`, `origin/main` and tags as plain data, answering the four git questions the guard
 * asks (`ls-files`, `tag --list`, `rev-list --count`, `diff --name-only`) and refusing every other one by name. `row-claim-stale-rule-git.e2e.test.ts` runs one list of
 * cases against it and against real git, so it cannot drift. A history here is a straight line or a fork; it merges nothing.
 *
 * A repository with no commit yet, at a root of its own that exists nowhere on disk.
 */
export function memoryRuleRepository(): RuleRepository {
  const state: MemoryRepositoryState = { commits: new Map(), refs: new Map(), head: null };
  made.count += 1;
  return {
    root: `/memory/rule-repository-${made.count}`,
    commit: (path, text) => commitOn(state, path, text),
    setRef: (ref, sha) => void state.refs.set(ref, sha),
    detach: (sha) => void Object.assign(state, { head: sha }),
    tag: (sha, name) => void state.refs.set(`refs/tags/${name}`, sha),
    run: (arguments_) => answer(state, arguments_),
  };
}

function commitOn(state: MemoryRepositoryState, path: string, text: string): string {
  const { commits } = state;
  const parent = state.head === null ? null : present(commits.get(state.head), "the commit the head is at");
  const sha = String(state.commits.size + 1).padStart(40, "0");
  state.commits.set(sha, { sha, parent, files: new Map([...(parent?.files ?? []), [path, text]]) });
  Object.assign(state, { head: sha });
  return sha;
}

function answer(state: MemoryRepositoryState, arguments_: string[]): string {
  const [command] = arguments_;
  const paths = arguments_.includes("--") ? arguments_.slice(arguments_.indexOf("--") + 1) : [];
  if (command === "ls-files") return lines(filesOf(commitAt(state, "HEAD")).filter(under(paths)));
  if (command === "tag" && arguments_[1] === "--list") return lines(tagsOf(state));
  if (command === "rev-list" && arguments_[1] === "--count") return `${behind(state, arguments_[2], paths)}\n`;
  if (command === "diff" && arguments_[2] === "--name-only") return lines(changedSinceFork(state, arguments_[3], paths));
  throw new Error(`the in-memory rule repository does not know \`git ${arguments_.join(" ")}\``);
}

const lines = (items: string[]) => items.map((item) => `${item}\n`).join("");

const under = (paths: string[]) => (file: string) => paths.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path));

const filesOf = (commit: MemoryCommit) => commit.files.keys().toArray().toSorted(compareCodeUnits);

const tagsOf = (state: MemoryRepositoryState) => state.refs.keys().filter((ref) => ref.startsWith("refs/tags/")).map((ref) => ref.slice("refs/tags/".length)).toArray().toSorted(compareCodeUnits);

function commitAt(state: MemoryRepositoryState, ref: string): MemoryCommit {
  const sha = ref === "HEAD" ? state.head : state.refs.get(ref === "origin/main" ? "refs/remotes/origin/main" : ref);
  const commit = sha === null || sha === undefined ? undefined : state.commits.get(sha);
  if (commit === undefined) throw Object.assign(new Error(`fatal: ambiguous argument '${ref}': unknown revision`), { status: 128 });
  return commit;
}

/**
 * The paths `commit` changed against its parent.
 */
const changedBy = (commit: MemoryCommit) => filesOf(commit).filter((file) => commit.files.get(file) !== commit.parent?.files.get(file));

/**
 * How many commits `<from>..<to>` holds that change one of the paths.
 * @param state the repository
 * @param range the range, as git spells it
 * @param paths the pathspec
 */
function behind(state: MemoryRepositoryState, range: string, paths: string[]): number {
  const [from, to] = range.split("..", 2);
  const had = new Set(history(commitAt(state, from)));
  return history(commitAt(state, to)).filter((commit) => !had.has(commit) && changedBy(commit).some(under(paths))).length;
}

function history(commit: MemoryCommit | null): MemoryCommit[] {
  return commit === null ? [] : [commit, ...history(commit.parent)];
}

/**
 * What the second side of `<left>...<right>` changed since the two forked.
 * @param state the repository
 * @param range the range, as git spells it
 * @param paths the pathspec
 */
function changedSinceFork(state: MemoryRepositoryState, range: string, paths: string[]): string[] {
  const [left, right] = range.split("...", 2);
  const tip = commitAt(state, right);
  const ofLeft = new Set(history(commitAt(state, left)));
  const fork = history(tip).find((commit) => ofLeft.has(commit));
  return filesOf(tip).filter((file) => tip.files.get(file) !== fork?.files.get(file)).filter(under(paths));
}
