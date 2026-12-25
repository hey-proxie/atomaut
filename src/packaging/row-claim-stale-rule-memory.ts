/**
 * THE IN-MEMORY REPOSITORY THE STALE-RULE GUARD IS UNIT-TESTED OVER: commits, `HEAD`, `origin/main` and tags as plain data, answering the four git questions the guard
 * asks (`ls-files`, `tag --list`, `rev-list --count`, `diff --name-only`) and refusing every other one by name. `row-claim-stale-rule-git.e2e.test.ts` runs one list of
 * cases against it and against real git, so it cannot drift. A history here is a straight line or a fork; it merges nothing.
 */
type Commit = { sha: string; parent: Commit | null; files: ReadonlyMap<string, string> };

export type RuleRepository = {
  root: string;
  commit: (path: string, text: string) => string;
  setRef: (ref: string, sha: string) => void;
  detach: (sha: string) => void;
  tag: (sha: string, name: string) => void;
  run: (args: string[]) => string;
};

type State = { commits: Map<string, Commit>; refs: Map<string, string>; head: string | null };

let made = 0;

/** A repository with no commit yet, at a root of its own that exists nowhere on disk. */
export function memoryRuleRepository(): RuleRepository {
  const state: State = { commits: new Map(), refs: new Map(), head: null };
  made += 1;
  return {
    root: `/memory/rule-repository-${made}`,
    commit: (path, text) => commitOn(state, path, text),
    setRef: (ref, sha) => void state.refs.set(ref, sha),
    detach: (sha) => void Object.assign(state, { head: sha }),
    tag: (sha, name) => void state.refs.set(`refs/tags/${name}`, sha),
    run: (args) => answer(state, args),
  };
}

function commitOn(state: State, path: string, text: string): string {
  const { commits } = state;
  const parent = state.head === null ? null : commits.get(state.head)!;
  const sha = String(state.commits.size + 1).padStart(40, "0");
  state.commits.set(sha, { sha, parent, files: new Map([...(parent?.files ?? []), [path, text]]) });
  Object.assign(state, { head: sha });
  return sha;
}

function answer(state: State, args: string[]): string {
  const [command] = args;
  const paths = args.includes("--") ? args.slice(args.indexOf("--") + 1) : [];
  if (command === "ls-files") return lines(filesOf(commitAt(state, "HEAD")).filter(under(paths)));
  if (command === "tag" && args[1] === "--list") return lines(tagsOf(state));
  if (command === "rev-list" && args[1] === "--count") return `${behind(state, args[2]!, paths)}\n`;
  if (command === "diff" && args[2] === "--name-only") return lines(changedSinceFork(state, args[3]!, paths));
  throw new Error(`the in-memory rule repository does not know \`git ${args.join(" ")}\``);
}

const lines = (items: string[]) => items.map((item) => `${item}\n`).join("");

const under = (paths: string[]) => (file: string) => paths.some((path) => (path.endsWith("/") ? file.startsWith(path) : file === path));

const filesOf = (commit: Commit) => [...commit.files.keys()].sort();

const tagsOf = (state: State) => [...state.refs.keys()].filter((ref) => ref.startsWith("refs/tags/")).map((ref) => ref.slice("refs/tags/".length)).sort();

function commitAt(state: State, ref: string): Commit {
  const sha = ref === "HEAD" ? state.head : state.refs.get(ref === "origin/main" ? "refs/remotes/origin/main" : ref);
  const commit = sha === null || sha === undefined ? undefined : state.commits.get(sha);
  if (commit === undefined) throw Object.assign(new Error(`fatal: ambiguous argument '${ref}': unknown revision`), { status: 128 });
  return commit;
}

/**
 * The paths `commit` changed against its parent.
 */
const changedBy = (commit: Commit) => filesOf(commit).filter((file) => commit.files.get(file) !== commit.parent?.files.get(file));

/**
 * How many commits `<from>..<to>` holds that change one of the paths.
 * @param state the repository
 * @param range the range, as git spells it
 * @param paths the pathspec
 */
function behind(state: State, range: string, paths: string[]): number {
  const [from, to] = range.split("..");
  const had = new Set(history(commitAt(state, from!)));
  return history(commitAt(state, to!)).filter((commit) => !had.has(commit) && changedBy(commit).some(under(paths))).length;
}

function history(commit: Commit | null): Commit[] {
  return commit === null ? [] : [commit, ...history(commit.parent)];
}

/**
 * What the second side of `<left>...<right>` changed since the two forked.
 * @param state the repository
 * @param range the range, as git spells it
 * @param paths the pathspec
 */
function changedSinceFork(state: State, range: string, paths: string[]): string[] {
  const [left, right] = range.split("...");
  const tip = commitAt(state, right!);
  const ofLeft = new Set(history(commitAt(state, left!)));
  const fork = history(tip).find((commit) => ofLeft.has(commit));
  return filesOf(tip).filter((file) => tip.files.get(file) !== fork?.files.get(file)).filter(under(paths));
}
