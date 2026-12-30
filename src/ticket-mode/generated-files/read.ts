// @ts-check
import { withinTime } from "../../install/time-limit.ts";
import { attemptAsync } from "../../lib/attempt.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { repositoryOf } from "../board-view/waits-on.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { READ_RETRY_MS } from "../queue/waits/start-reads.ts";
import type { Git } from "../worktree-ready/index.types.ts";
import { GENERATED_DECLARATION, parseGenerated, prefixedGenerated } from "./declared.ts";
import type { Generated } from "./declared.types.ts";
import type { Kept } from "./read.types.ts";

/** How long the board keeps what it read of a repository's declaration before it reads it again. */
export const GENERATED_TTL_MS = 10 * 60_000;

/** The remote-tracking refs a default branch is read from, in order: the one the clone knows as its default, then the two names a default branch has. */
export const DEFAULT_BRANCH_REFS = ["origin/HEAD", "origin/main", "origin/master"] as const;

/** What each pool (its context) kept, by repository. */
const kept = new WeakMap<object, Map<string, Kept>>();

/**
 * The generated files `repository` declares, as the pool `context` last read them (A11-558); none for a repository not read yet or whose declaration could not be read. A DECLARATION THE BOARD CANNOT READ COUNTS AS NONE: a missing file, an unreadable clone and
 * a refused file each leave the repository with no generated files, so every file counts for overlap, and a bad declaration makes the board stricter, never looser.
 */
export const generatedOf = (context: PoolContext, repository: string): readonly Generated[] => keptFor(context).get(repository)?.files ?? [];

/** Every file the pool `context` has read a declaration of, repository-prefixed (`<repo>:<path>`) as the overlap names them. */
export const declaredPaths = (context: PoolContext): string[] => [...keptFor(context)].flatMap(([repository, { files }]) => prefixedGenerated(repository, files));

/**
 * The repositories of the pool `context` whose declaration is to be read now: those a queued or live run, or a run with a pull request open, works in, that this machine has a clone of, and that were never read or were read {@link GENERATED_TTL_MS}
 * ago (or {@link READ_RETRY_MS} ago, when the read failed). The time of the read is taken here, as it is begun, so the next pass does not ask again while it is out. The read is made beside the pass (`pool-start-reads.ts`), and the pass decides from what it last kept, so no start waits for git.
 */
export function takeGeneratedToRead(context: PoolContext): string[] {
  const at = context.now();
  const due = [...reposAtWork(context)].filter((repository) => context.settings.clones[repository] !== undefined && at - (keptFor(context).get(repository)?.at ?? -Infinity) >= GENERATED_TTL_MS);
  for (const repository of due) keptFor(context).set(repository, { at, files: generatedOf(context, repository) });
  return due;
}

/** Read the declaration of each of `repos` at once, for the pool `context`, and keep what each says. Never throws. */
export async function readGenerated(context: PoolContext, repos: readonly string[]): Promise<void> {
  const read = await Promise.all(repos.map(async (repository) => [repository, await readOne(context, repository)] as const));
  for (const [repository, files] of read) keptFor(context).set(repository, keptAfter(context.now(), files));
}

/** What to keep of a read made at time `at`: its `files`, or, for a read that failed (null), no files and a time that makes the repository due again after {@link READ_RETRY_MS} and not after {@link GENERATED_TTL_MS}. PURE. */
const keptAfter = (at: number, files: readonly Generated[] | null): Kept =>
  files === null ? { at: at - GENERATED_TTL_MS + READ_RETRY_MS, files: [] } : { at, files };

/** What the pool `context` kept, by repository. */
function keptFor(context: PoolContext): Map<string, Kept> {
  const found = kept.get(context) ?? new Map<string, Kept>();
  kept.set(context, found);
  return found;
}

/** The repositories the queued and live runs of the pool `context` work in, and those of the runs with a pull request still open. */
const reposAtWork = (context: PoolContext): Set<string> =>
  new Set(context.store.get().entries.flatMap((entry) => (entry.phase === "finished" && openPulls(entry).length === 0 ? [] : [repositoryOf(entry), ...(entry.repos ?? []), ...openPulls(entry).map(({ repo }) => repo)])).filter((repository): repository is string => typeof repository === "string"));

/** What the declaration of `repository` says in the clone the pool `context` has of it: its files, or null, with the reason said, when it could not be read or was refused. */
async function readOne(context: PoolContext, repository: string): Promise<readonly Generated[] | null> {
  try {
    return filesIn(context, repository, await withinTime(context.readMs, `the read of ${repository}'s ${GENERATED_DECLARATION}`, declarationText(context.git, context.settings.clones[repository])));
  } catch (error) {
    return none(context, repository, `could not be read: ${messageOf(error)}`);
  }
}

/** The files the declaration `text` of `repository` names, none when it has no declaration (null), or null when the declaration is refused, which the pool `context` says. */
function filesIn(context: PoolContext, repository: string, text: string | null): readonly Generated[] | null {
  if (text === null) return [];
  const declared = parseGenerated(text);
  return declared.ok ? declared.files : none(context, repository, `refused: ${declared.reason}`);
}

/** No answer for `repository`, because its declaration `why`: said once for the pool `context`, so the same reason is not logged again on the next read. Every file counts for overlap meanwhile. */
function none(context: PoolContext, repository: string, why: string): null {
  const said = `generated:${repository}:${why}`;
  if (!context.recordSaid.has(said)) log(`${repository}: ${GENERATED_DECLARATION} ${why}; every file counts for overlap`);
  context.recordSaid.add(said);
  return null;
}

/**
 * The text of the declaration on the default branch of the `clone` as the clone last fetched it, read by `git`, or null when the branch has none. It fetches nothing: the board's own fetches (a worktree's, a base merge's) keep the
 * clone's default branch current, and a read that fetched too would run beside them in the same clone. Throws when the clone cannot be read.
 */
async function declarationText(git: Git, clone: string): Promise<string | null> {
  const ref = await defaultRef(git, clone);
  const output = await git(clone, ["ls-tree", "--name-only", ref, "--", GENERATED_DECLARATION]);
  const listed = output.trim();
  return listed === "" ? null : git(clone, ["show", `${ref}:${GENERATED_DECLARATION}`]);
}

/** The first of {@link DEFAULT_BRANCH_REFS} the `clone` has, asked of `git`. Throws when it has none. */
export async function defaultRef(git: Git, clone: string): Promise<string> {
  for (const ref of DEFAULT_BRANCH_REFS) if (await hasRef(git, clone, ref)) return ref;
  throw new Error(`the clone has none of ${DEFAULT_BRANCH_REFS.join(", ")}`);
}

/** Whether the `clone` has the `ref`, asked of `git`. */
const hasRef = async (git: Git, clone: string, ref: string): Promise<boolean> => {
  const answer = await attemptAsync(() => git(clone, ["rev-parse", "--verify", "--quiet", ref]));
  return answer.ok;
};
