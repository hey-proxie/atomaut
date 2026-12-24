/**
 * Ancestry read from a repository's declared clone, with at most one fetch of its tags per run, and the declaration of where each repository is cloned.
 */
import type { Repository, Range, DeclaredClones } from "./reading-shapes.ts";
import { attempt, runGit } from "./read-budget.ts";
import { readFileSync } from "node:fs";

const SHORT_SHA = 8;
const TAG_REF_PREFIX = "refs/tags/";

/**
 * Ancestry from ONE repository's declared clone, with the fallback NAMED. `range` answers `null` when the clone cannot answer (no clone declared, or it lacks `base` or `head` even after
 * one `git fetch --tags origin`, bounded by the repository's read limits), and `fellBack` runs the GitHub read in its place and counts it, so `source` can say which answered.
 * Git answers in milliseconds what GitHub's `compare` answers in 2 to 7 seconds a page, and a busy repository cannot be read at that speed inside its budget. Only a tag the clone does not hold even after one fetch of its tags is asked of GitHub, one call for that tag.
 * @param options the repository and the clones declared for it
 * @param options.repository the repository
 * @param options.clones where each repository is cloned
 */
export function cloneReader({ repository, clones }: { repository: Repository; clones: DeclaredClones; }) {
  const name = repository.repo.split("/").pop() ?? repository.repo;
  const path = clones.clones[name] ?? null;
  const { tally, tags } = cloneStateOf({ path, name, unreadable: clones.unreadable });
  return {
    range: ({ base, head }: { base: string; head: string; }): Range | null => rangeOrRecord({ path, name, tally, tags, base, head }),
    tagCommit: (tag: string): string | null => (path === null ? null : attempt(() => tags.commitOf(tag))),
    parentOf: (commit: string) => parentInClone({ path, commit }),
    fellBack: tally.fellBackTo,
    source: tally.describe,
  };
}


/**
 * The tally and the tags of one repository's clone.
 * @param options the clone's path, the repository's name and why the declaration is unreadable
 * @param options.path the clone's path, `null` when none is declared
 * @param options.name the repository's name
 * @param options.unreadable why the declaration could not be read, if it could not
 */
function cloneStateOf({ path, name, unreadable }: { path: string | null; name: string; unreadable?: string; }) {
  return { tally: cloneTallyOf(path === null ? (unreadable ?? `no clone is declared for ${name}`) : null), tags: new CloneTags(path as string) };
}

/** How each range of one repository was answered: by the clone, by GitHub, and why the clone did not answer. */
type CloneTally = { noteWhy: (reason: string) => void; countClone: () => void; fellBackTo: <T>(read: () => T) => T; describe: () => string; };

/**
 * A tally of one repository's ranges, kept in its own state.
 * @param why why the clone is not declared, or `null`
 */
function cloneTallyOf(why: string | null): CloneTally {
  const state = { clone: 0, github: 0, why };
  return {
    noteWhy: (reason) => { state.why ??= reason; },
    countClone: () => { state.clone += 1; },
    fellBackTo: (read) => { state.github += 1; return read(); },
    describe: () => describeCloneSource(state),
  };
}

/**
 * One range from the clone, `null` when the clone cannot answer it.
 * @param options the clone, the repository's name, the tally, the tags and the two commits
 * @param options.path the clone's path, `null` when none is declared
 * @param options.name the repository's name
 * @param options.tally how the ranges were answered
 * @param options.tags the clone's tags
 * @param options.base the older commit
 * @param options.head the newer commit
 */
function rangeOrRecord({ path, name, tally, tags, base, head }: { path: string | null; name: string; tally: CloneTally; tags: CloneTags; base: string; head: string; }): Range | null {
  try {
    return rangeInClone({ path, name, tally, tags, base, head });
  } catch (err: any) {
    tally.noteWhy(`the clone of ${name} could not be read (${String(err?.message ?? err).split("\n")[0]})`);
    return null;
  }
}

/**
 * The range between two commits when the clone holds both, after one fetch of its tags if it lacks one.
 * @param options the clone, the repository's name, the tally, the tags and the two commits
 * @param options.path the clone's path, `null` when none is declared
 * @param options.name the repository's name
 * @param options.tally how the ranges were answered
 * @param options.tags the clone's tags
 * @param options.base the older commit
 * @param options.head the newer commit
 */
function rangeInClone({ path, name, tally, tags, base, head }: { path: string | null; name: string; tally: CloneTally; tags: CloneTags; base: string; head: string; }): Range | null {
  if (path === null) return null;
  const absent = missingCommit({ path, tags, commits: [base, head] });
  if (absent !== null) {
    tally.noteWhy(`the clone of ${name} lacks ${absent.slice(0, SHORT_SHA)}${tags.fetchFailure()}`);
    return null;
  }
  const range = cloneRange(path, { base, head });
  tally.countClone();
  return range;
}

/**
 * The first of the commits the clone does not hold, after one fetch of its tags; `null` when it holds them all.
 * @param options the clone, its tags and the commits
 * @param options.path the clone's path
 * @param options.tags the clone's tags
 * @param options.commits the commits that must be held
 */
function missingCommit({ path, tags, commits }: { path: string; tags: CloneTags; commits: string[]; }): string | null {
  const missing = () => commits.find((commit) => !hasCommit(path, commit)) ?? null;
  if (missing() === null) return null;
  tags.fetchOnce();
  return missing();
}

/**
 * Whether the clone holds a commit.
 * @param path the clone's path
 * @param commit the commit whose presence is asked
 */
function hasCommit(path: string, commit: string): boolean {
  return gitHolds(path, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]);
}

/**
 * The only parent of a commit in the clone, `null` for none or two, or when the clone does not hold it.
 * @param options the clone's path and the commit
 * @param options.path the clone's path, `null` when none is declared
 * @param options.commit the commit whose parent is asked for
 */
function parentInClone({ path, commit }: { path: string | null; commit: string; }): string | null {
  if (path === null || !hasCommit(path, commit)) return null;
  const [, ...parents] = runGit(path, ["rev-list", "--parents", "-n", "1", commit]).trim().split(" ");
  return parents.length === 1 ? parents[0] : null;
}

/**
 * What answered a range read: `clone`, or `github compare` with the reason the clone did not (and how many of the ranges it did answer).
 * @param tally how many ranges the clone answered and how many GitHub did, and why the clone did not
 * @param tally.clone the ranges the clone answered
 * @param tally.github the ranges GitHub answered
 * @param tally.why why the clone did not answer every range, or `null`
 */
function describeCloneSource(tally: { clone: number; github: number; why: string | null; }): string {
  if (tally.github === 0 && tally.clone > 0) return "clone";
  if (tally.github === 0) return "none read";
  return `github compare (${tally.why ?? "the clone was not asked"}${tally.clone > 0 ? `; the clone answered ${tally.clone} range${tally.clone === 1 ? "" : "s"}` : ""})`;
}

/**
 * How `head` stands to `base` in a clone that holds both, and the commits from `base` to `head`, oldest first.
 * @param clone the clone to read
 * @param bounds the two commits to compare
 * @param bounds.base the older commit
 * @param bounds.head the newer commit
 */
function cloneRange(clone: string, { base, head }: { base: string; head: string }): Range {
  const ahead = gitHolds(clone, ["merge-base", "--is-ancestor", base, head]);
  const status = ahead ? (base === head ? "identical" : "ahead") : gitHolds(clone, ["merge-base", "--is-ancestor", head, base]) ? "behind" : "diverged";
  const commits = runGit(clone, ["rev-list", "--reverse", "--topo-order", `${base}..${head}`]).split("\n").filter((line) => line !== "");
  return { status, commits };
}

/**
 * What one repository's clone has been asked this run about its tags: whether they were fetched, why that fetch failed (named with the answer that needed it),
 * and the tags it lists once listed.
 */
class CloneTags {
  private fetched = false;
  private failure = "";
  private listed: Map<string, string> | null = null;
  private readonly clone: string;

  constructor(clone: string) {
    this.clone = clone;
  }

  /** The commit `tag` names, after one fetch of the clone's tags if it does not hold it: `null` for a tag it does not hold even then. THROWS when the clone cannot be listed. */
  commitOf(tag: string): string | null {
    const held = this.list().get(tag);
    if (held !== undefined || this.fetched) return held ?? null;
    this.fetchOnce();
    this.listed = null;
    return this.list().get(tag) ?? null;
  }

  /** Fetches the clone's tags, ONCE per run: a failed fetch is kept for {@link fetchFailure} and not retried. */
  fetchOnce(): void {
    if (this.fetched) return;
    this.fetched = true;
    this.failure = tagFetchFailure(this.clone);
  }

  /** `""`, or the clause that says why the one fetch of the tags failed, to follow what the clone lacked. */
  fetchFailure(): string {
    return this.failure;
  }

  /** Every tag the clone holds and the commit it names, from ONE `for-each-ref`: `%(*objectname)` is the commit an annotated tag points at, empty for a lightweight one, whose `%(objectname)` is it. Listed once and kept. */
  private list(): Map<string, string> {
    this.listed ??= new Map(runGit(this.clone, ["for-each-ref", "--format=%(refname) %(*objectname) %(objectname)", "refs/tags"]).split("\n").filter((line) => line !== "")
      .map((line) => { const [name, peeled, object] = line.split(" "); return [name.slice(TAG_REF_PREFIX.length), peeled === "" ? object : peeled] as [string, string]; }));
    return this.listed;
  }
}

/**
 * The one fetch of a clone's tags, and the clause that says why it failed ("" when it did not).
 * @param clone the clone to fetch
 */
function tagFetchFailure(clone: string): string {
  try {
    runGit(clone, ["fetch", "--quiet", "--tags", "origin"]);
    return "";
  } catch (err: any) {
    return ` and the fetch of its tags failed (${String(err?.message ?? err).split("\n")[0]})`;
  }
}

/**
 * @param clone the clone to run git in
 * @param args the git arguments
 * @returns whether `git -C clone <args>` exits 0; exit 1 is the answer "no", any other failure throws
 */
function gitHolds(clone: string, args: string[]): boolean {
  try {
    runGit(clone, args);
    return true;
  } catch (err: any) {
    if (err?.status === 1) return false;
    throw err;
  }
}

/**
 * The host's declaration of where each repository is cloned: the `clones` map of the file `$ATOMAUT_HOST` names. Read HERE and not through `host-config.ts`, because that module
 * resolves the home checkout when it is LOADED and throws where nothing is declared, which would make this leaf unimportable by a test or a shell with no host. A declaration
 * that is unset or cannot be read is NAMED and reads as no clone: the `compare` read it falls back to is the answer the tool always gave.
 * @param env the environment to read `ATOMAUT_HOST` from, the process's by default
 */
export function declaredClones(env: Record<string, string | undefined> = process.env): DeclaredClones {
  const path = env.ATOMAUT_HOST;
  return path === undefined || path === "" ? { clones: {}, unreadable: "no host declaration is set (ATOMAUT_HOST)" } : readDeclaredClones(path);
}

/**
 * The clones of a host declaration file, or why it cannot be read.
 * @param path the declaration file
 */
function readDeclaredClones(path: string): DeclaredClones {
  try {
    const clones = JSON.parse(readFileSync(path, "utf8")).clones;
    return { clones: clones !== null && typeof clones === "object" ? clones : {} };
  } catch (err: any) {
    return { clones: {}, unreadable: `the host declaration could not be read (${String(err?.message ?? err).split("\n")[0]})` };
  }
}
