// @ts-check
/**
 * A check red on the head of the default branch, or on another open pull request whose files touch none of the run's plan paths, is red for a reason no diff of the run's changes can mend, so it gets no fix round.
 * "Fails identically" means the same check name fails: it is decided again on every watch from fresh reads, so a check main has since fixed goes back to the run, and one main reports passing brings its pull request up to date with main.
 */
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { DefaultBranchRed } from "../../plugins/contracts/code-host/ci.types.ts";
import { doesPathsOverlap as pathsOverlap } from "../board-view/file-holds/overlap-hold/path-overlap.ts";
import { repositorySlugOf } from "../board-view/pull-url.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { stackBlockersOf } from "../board-view/waits-on.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { messageOf } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { noteMainReds } from "../queue-returns/main-reds.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import type { ForeignReds, ForeignRedsRead, MainAsked, MainRead, PassRead } from "./pool-foreign-checks.types.ts";

/**
 * What a pass knows of the checks that fail where the run cannot mend them, for the open pull request at a URL of an entry (A11-215): `names` are the checks failing on the default branch's head or on other runs' pull requests,
 * `onMain` the ones failing on the default branch's head alone, and `mainPassing` the ones that branch's head reports as passing. A check that is not failing there is not thereby passing,
 * because a pending check, a missing one and a failed read all look like that: `mainPassing` is empty when the default branch could not be read, and null when the host cannot say which checks pass (it reads no default branch, or
 * its reading has no `passing`, as a host of 1.14's has none), which is no evidence that any does.
 */
const NOTHING: ForeignRedsRead = { names: new Set(), onMain: new Set(), mainPassing: null, mainPending: null, mainBranch: null };

/** No check is red elsewhere: what a caller that asked nothing says. */
export const NO_FOREIGN_REDS: ForeignReds = async () => NOTHING;

/**
 * Whether a pull request in `repo` changes none of `paths`: its list of files is whole, and no file in it is under a path. A list cut short may touch one. PURE.
 * @param read what the pass read of the pull request
 * @param repository the name of the pull request's repository, without its owner
 * @param paths the plan's paths, each prefixed with its repository
 */
const isTouchingNone = (read: PullFeedback, repository: string, paths: readonly string[]): boolean =>
  read.filesComplete && read.files.every((file) => paths.every((path) => !pathsOverlap(path, `${repository}:${file}`)));

/**
 * Whether two runs are sequenced on purpose, one the other's blocker: the one stacked on the other runs its checks over the other's code, so a failure of one is the other's code speaking and says nothing
 * of the first (`exempt` in `pull-status-and-notes/` keeps them from holding each other for the same reason). PURE.
 * @param entry one run
 * @param other the run it may be sequenced with
 */
const isSequenced = (entry: Entry, other: Entry): boolean =>
  stackBlockersOf(entry).some(({ key }) => key === other.ticket.key) || stackBlockersOf(other).some(({ key }) => key === entry.ticket.key);

/**
 * What a watch pass knows of checks that fail where a run cannot mend them: the default branch's red checks, read once for each repository in the pass, and the red checks of the other runs' pull requests
 * the pass read. {@link ForeignReds} answers for one open pull request of a run.
 * A check main reports passing is not held for other runs' pull requests failing it too, since a batch of runs that all failed one check would otherwise hold one another for ever.
 * @param context the pool's context, for the code host's reads
 * @param pass the finished runs the watch pass read, with their open pull requests
 */
export function foreignRedsOf(context: PoolContext, pass: readonly PassRead[]): ForeignReds {
  const main = new Map<string, MainRead>();
  return async (entry, url) => {
    const repository = repositorySlugOf(url);
    if (repository === null) return NOTHING;
    const read = main.get(repository) ?? await readMain(context, repository);
    main.set(repository, read);
    const { failing, passing, pending, branch } = read;
    const elsewhere = [...failingElsewhere(pass, entry, url)].filter((name) => passing === null || !passing.has(name));
    return { names: new Set([...failing, ...elsewhere]), onMain: failing, mainPassing: passing, mainPending: pending, mainBranch: branch };
  };
}

/**
 * The checks failing on the other open pull requests of `url`'s repository that the pass read, belonging to other runs on the board that are not its blocker or its dependent and changing none of the run's plan paths. A run whose plan declares no
 * paths has no region to compare with, and a pull request whose list of files was cut short may touch it: neither counts. PURE.
 * @param pass the finished runs the watch pass read, with their open pull requests
 * @param entry the run whose check is answered
 * @param url the pull request of that run that is answered
 */
function failingElsewhere(pass: readonly PassRead[], entry: Entry, url: string): ReadonlySet<string> {
  const paths = entry.paths ?? [];
  const repository = repositorySlugOf(url);
  if (repository === null || paths.length === 0) return new Set();
  const names = pass.filter((other) => other.entry.ticket.key !== entry.ticket.key && !isSequenced(entry, other.entry)).flatMap((other) => other.open.flatMap(({ url: otherUrl, read }) => {
    const pullRepository = openPulls(other.entry).find((pr) => pr.url === otherUrl)?.repo;
    return pullRepository !== undefined && repositorySlugOf(otherUrl) === repository && isTouchingNone(read, pullRepository, paths) ? read.failures.map(({ name }) => name) : [];
  }));
  return new Set(names);
}

/**
 * The checks failing on the head of `repository`'s default branch and the ones passing there, or none of either when the code host cannot say: a host without the read, one that could not ask, and one that threw are all
 * "main is not known to be red", so the run's checks are answered as before, and none is known to be green either (A11-215): a read that failed leaves `passing` empty, a host that cannot say leaves it null. Said in the log once for the pass when the host could not ask.
 * @param context the pool's context, for the code host
 * @param repository the repository's slug, its owner and name
 */
export async function readMain(context: PoolContext, repository: string): Promise<MainRead> {
  const unread: MainRead = { failing: new Set(), passing: new Set(), pending: null, branch: null };
  try {
    if (context.codeHost.readDefaultBranchRed === undefined) return { failing: new Set(), passing: null, pending: null, branch: null };
    return await recorded(context, repository, mainReadOf(context, await context.codeHost.readDefaultBranchRed(repository), { repository, unread }));
  } catch (error) {
    noteMainUnread(context, repository, ` (${messageOf(error)})`);
    return unread;
  }
}

/** `read`, once the checks it saw red on `repository`'s default branch are recorded in `context`'s state directory (HEY-679). */
async function recorded(context: PoolContext, repository: string, read: MainRead): Promise<MainRead> {
  await noteMainReds(context.settings.stateDir, repository, { ...read, now: context.now() });
  return read;
}

/** Tells the rule of repeated reads of `context` that the checks on `repository`'s default branch could not be read, and `why` when the host said. */
function noteMainUnread(context: PoolContext, repository: string, why: string): void {
  readMissed(context, { key: `main-red ${repository}`, service: "github", words: `the checks failing on ${repository}'s default branch could not be read, so a check there is neither known to be red nor to be green${why}`, undone: "checks red on a default branch are not known" });
}

function mainReadOf(context: PoolContext, red: DefaultBranchRed | null, { repository, unread }: MainAsked): MainRead {
  if (red === null) {
    noteMainUnread(context, repository, "");
    return unread;
  }
  readAnswered(context, `main-red ${repository}`);
  return { failing: new Set(red.failing), passing: red.passing === undefined ? null : new Set(red.passing), pending: red.pending === undefined ? null : new Set(red.pending), branch: red.branch };
}
