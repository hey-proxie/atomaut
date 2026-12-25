/**
 * Test support: a clone held as plain data, answering `CloneGit`. `clone-git.e2e.test.ts` runs one list of cases against this and the real adapter, so it cannot drift from git.
 */
import type { CloneGit } from "./clone-git.ts";

/** Commits by sha with their parents, inserted parents first (which is the order `commitsBetween` answers in), and tags by the commit they name. */
export type MemoryHistory = { commits: Map<string, string[]>; tags: Map<string, string> };

/** `origin` is what a fetch brings, none for a clone with no `origin`; a `broken` clone answers no question at all. */
export type MemoryCloneState = MemoryHistory & { origin?: MemoryHistory; broken?: boolean; fetches: string[] };

/**
 * A straight line of history, each commit the parent of the next, with no tags.
 * @param shas the commits, oldest first
 */
export const linearHistory = (shas: readonly string[]): MemoryHistory => ({ commits: new Map(shas.map((sha, index) => [sha, index === 0 ? [] : [shas[index - 1]]])), tags: new Map() });

/**
 * The stand-in over `state`, which a test may read (`fetches`) and change.
 * @param state what the clone holds
 */
export function memoryClone(state: MemoryCloneState): CloneGit {
  return {
    holds: (commit) => answering(state).commits.has(commit),
    isAncestor: (older, newer) => reachable(state, newer).has(held(state, older)),
    commitsBetween: (base, head) => between(state, base, head),
    parentsOf: (commit) => [...(answering(state).commits.get(held(state, commit)) as string[])],
    tagCommits: () => new Map(answering(state).tags),
    fetchTags: () => fetchFromOrigin(state),
  };
}

function answering(state: MemoryCloneState): MemoryCloneState {
  if (state.broken === true) throw new Error("fatal: not a git repository");
  return state;
}

function held(state: MemoryCloneState, commit: string): string {
  if (!answering(state).commits.has(commit)) throw new Error(`fatal: Not a valid commit name ${commit}`);
  return commit;
}

function reachable(state: MemoryCloneState, from: string): Set<string> {
  const found = new Set<string>();
  const todo = [held(state, from)];
  while (todo.length > 0) visit(state, todo, found);
  return found;
}

function visit(state: MemoryCloneState, todo: string[], found: Set<string>): void {
  const commit = todo.pop() as string;
  if (found.has(commit)) return;
  found.add(commit);
  todo.push(...(state.commits.get(commit) ?? []));
}

function between(state: MemoryCloneState, base: string, head: string): string[] {
  const [excluded, included] = [reachable(state, base), reachable(state, head)];
  return [...state.commits.keys()].filter((commit) => included.has(commit) && !excluded.has(commit));
}

function fetchFromOrigin(state: MemoryCloneState): void {
  const { origin } = answering(state);
  state.fetches.push("fetch");
  if (origin === undefined) throw new Error("fatal: 'origin' does not appear to be a git repository");
  for (const [commit, parents] of origin.commits) state.commits.set(commit, parents);
  for (const [tag, commit] of origin.tags) state.tags.set(tag, commit);
}
