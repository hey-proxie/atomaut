import type { DefaultBranchRed } from "../../../src/plugins/contracts/code-host.types.ts";
import type { CodeHostPolicy } from "../../../src/plugins/manifest.types.ts";
import type { AsyncGh } from "../gh.ts";
import { failingChecks, settledChecks, type Check } from "../pulls/pull-feedback.ts";
import { laterPageArgs, laterPageQuery, readRestOfRollup, wholeRollup, type Contexts } from "../pulls/rollup-pages.ts";

/**
 * What is asked of each check, on the first page of the head's rollup and on every later one. A commit status is read as a check run, as `pulls/pull-feedback.ts` reads it.
 */
const CHECK_FIELDS = `
    __typename
    ... on CheckRun { name conclusion startedAt completedAt detailsUrl }
    ... on StatusContext { context state createdAt }
  `;

const LATER_QUERY = laterPageQuery(CHECK_FIELDS);

const QUERY = `query($owner: String!, $repo: String!) { repository(owner: $owner, name: $repo) { defaultBranchRef { name target {
  __typename
  ... on Commit { oid statusCheckRollup { contexts(first: 100) { pageInfo { hasNextPage endCursor } nodes {${CHECK_FIELDS}} } } }
} } } }`;

/** The `gh` arguments that ask the head of `named`'s default branch for its checks. */
const argsOf = (named: { owner: string; name: string }): string[] => ["api", "graphql", "-f", `query=${QUERY}`, "-f", `owner=${named.owner}`, "-f", `repo=${named.name}`];

/**
 * THE CHECKS FAILING ON THE HEAD OF `repository`'S DEFAULT BRANCH, and those whose newest run passed there (`passing`, which is positive evidence: a check still running or never run is in neither, and `pending`, those still to conclude), or null for "could not ask": a repository that is not `owner/name`, a refused `run`, a repository with no default branch or a branch whose
 * head is not a commit, an answer of another shape, and a check list that cannot be read whole (the newest run of a check may be on the page not read). A head with no check run on it is a branch with nothing failing, not null.
 * A check that main fails too, which no diff of the run's can mend, is told from one the run caused. Which checks are red is core's to decide, so the policy judges them, as `pulls/pull-feedback.ts` does.
 * @param repository the repository, as `owner/name`
 * @param run the executor each `gh` call goes through
 * @param policy the policy that judges which checks are red
 */
export function readDefaultBranchRed(repository: string, run: (args: string[]) => string, policy: CodeHostPolicy): DefaultBranchRed | null {
  const named = repositoryOf(repository);
  if (named === null) return null;
  return readRedOrNull(run, named, policy);
}

/** The head of a default branch as its first read answers it: the branch, the commit and the first page of its checks. */
type BranchHead = Readonly<{ branch: string; head: string; contexts: Contexts }>;

/** What the head of the default branch of `named` holds, read through `run` and judged by `policy`, or null when `run` refuses or answers a shape that is no reading either. */
function readRedOrNull(run: (args: string[]) => string, named: { owner: string; name: string }, policy: CodeHostPolicy): DefaultBranchRed | null {
  try {
    return wholeRed(run, named, policy);
  } catch {
    return null;
  }
}

/** {@link readRedOrNull} of `named` through `run` and `policy`, THROWING where that answers null for a refused or unreadable read. */
function wholeRed(run: (args: string[]) => string, named: { owner: string; name: string }, policy: CodeHostPolicy): DefaultBranchRed | null {
  const first = headIn(run(argsOf(named)));
  if (first === null) return null;
  const contexts = wholeRollup(first.contexts, (cursor) => run(laterPageArgs(LATER_QUERY, named, { oid: first.head, cursor })));
  return redOf({ ...first, contexts }, policy);
}

/** The head of the default branch from `text`, what `gh` printed, or null for an answer of another shape. */
function headIn(text: string): BranchHead | null {
  const answer = JSON.parse(text);
  const branch = answer?.data?.repository?.defaultBranchRef;
  const commit = branch?.target;
  if (typeof branch?.name !== "string" || commit?.__typename !== "Commit" || typeof commit.oid !== "string") return null;
  return { branch: branch.name, head: commit.oid, contexts: commit.statusCheckRollup?.contexts ?? {} };
}

/** What a default branch's `branch` at `head`, its check list `contexts` whole, holds as `policy` judges it. */
function redOf({ branch, head, contexts }: BranchHead, policy: CodeHostPolicy): DefaultBranchRed {
  const checks = (contexts.nodes ?? []) as Check[];
  const failing = [...new Set(failingChecks(checks, policy).map(({ name }) => name))];
  const { passing, pending } = settledChecks(checks, policy, new Set(failing));
  return { branch, head, failing, passing: [...new Set(passing)], pending: [...new Set(pending)] };
}

/**
 * The owner and name of a repository written `owner/name`, or null for any other text.
 * @param repository the text to read, as `owner/name`
 */
function repositoryOf(repository: string): { owner: string; name: string } | null {
  const match = /^([^/\s]+)\/([^/\s]+)$/.exec(repository);
  return match === null ? null : { owner: match[1], name: match[2] };
}

/**
 * {@link readDefaultBranchRed} without holding the process still.
 * @param repository the repository, as `owner/name`
 * @param run the asynchronous executor each `gh` call goes through
 * @param policy the policy that judges which checks are red
 */
export async function readDefaultBranchRedAsync(repository: string, run: AsyncGh, policy: CodeHostPolicy): Promise<DefaultBranchRed | null> {
  const named = repositoryOf(repository);
  if (named === null) return null;
  return readRedOrNullAsync(run, named, policy);
}

/** {@link readRedOrNull} of `named` through `run`, judged by `policy`, without holding the process still. */
async function readRedOrNullAsync(run: AsyncGh, named: { owner: string; name: string }, policy: CodeHostPolicy): Promise<DefaultBranchRed | null> {
  try {
    return await wholeRedAsync(run, named, policy);
  } catch {
    return null;
  }
}

/** {@link wholeRed} of `named` through `run` and `policy`, without holding the process still: null too for a check list that could not be read whole. */
async function wholeRedAsync(run: AsyncGh, named: { owner: string; name: string }, policy: CodeHostPolicy): Promise<DefaultBranchRed | null> {
  const first = headIn(await run(argsOf(named)));
  if (first === null) return null;
  const { contexts, cut } = await readRestOfRollup(first.contexts, (cursor) => run(laterPageArgs(LATER_QUERY, named, { oid: first.head, cursor })));
  return cut === null ? redOf({ ...first, contexts }, policy) : null;
}
