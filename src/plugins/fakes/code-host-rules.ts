// @ts-check
import type { CodeHostRows } from "../contracts/code-host-rows.ts";
import type { ClosingPullRead, CrossReferencingPull, OpenPullReview, PullCommit } from "../contracts/code-host-rows-facts.types.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "./code-host-rows.ts";
import { isLabelKnown, refusal } from "./code-host-claim.ts";
import { closedUnmerged } from "./pull-closed.ts";

/** What the claim's rules read of the world beyond its rows and pull requests. */
export type FakeRules = {
  /** The pull requests of repositories other than the world's own, by `owner/name` then number. */
  otherRepos: Map<string, Map<number, FakeRowPull>>;
  /** What the list of open pull requests answers for a pull request beyond what the pull request itself holds (its head, decision and author): its reviews, or any field laid over the derived answer. */
  reviews: Map<number, Partial<OpenPullReview>>;
  /** The commits of a pull request. */
  commits: Map<number, PullCommit[]>;
  /** The items that cross-reference a row, by `owner/name#number`; an `Error` is a refused read of just that timeline. */
  crossReferences: Map<string, CrossReferencingPull[] | Error>;
  /** Rows whose answer carries no `body` key at all, as a `gh` that was asked the wrong question answers. */
  bodyless: Set<number>;
  /** Rows whose shape is answered with the body alone: no labels and no `blockedBy` edge, as a lookup that did not carry them. */
  uncarried: Set<number>;
  /** The sub-issues of a row, by number. */
  subIssues: Map<number, number>;
  /** What the listing of open pull requests answers where it differs from the files a pull request changes: the first page, and how many it changes in all. */
  listings: Map<number, { listed: string[]; changedFiles: number }>;
  /** Repositories whose list of open pull requests cannot be read, and pull requests whose files cannot be paged. */
  listRefused: Map<string, Error>;
  pagedFilesRefused: Map<number, Error>;
  /** What comparing a commit with `main` answers, by sha: the answer, or `null` for "GitHub cannot say". */
  compare: Map<string, { status: string; files: string[] } | null>;
};

export const emptyRules = (): FakeRules => ({ otherRepos: new Map(), reviews: new Map(), commits: new Map(), crossReferences: new Map(), subIssues: new Map(), bodyless: new Set(), uncarried: new Set(), listings: new Map(), listRefused: new Map(), pagedFilesRefused: new Map(), compare: new Map() });

const isHome = (world: FakeRowsWorld, repo: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repo);

const stateOf = (pull: FakeRowPull): "OPEN" | "MERGED" | "CLOSED" => (pull.merged ? "MERGED" : closedUnmerged(pull) ? "CLOSED" : "OPEN");

/**
 * The pull requests of `repo`, in number order.
 * @param world the world the test seeds
 * @param repo the repository whose pull requests are wanted, `owner/name`
 */
const pullsIn = (world: FakeRowsWorld, repo: string): FakeRowPull[] => [...(isHome(world, repo) ? world.pulls : (world.rules.otherRepos.get(repo) ?? new Map<number, FakeRowPull>())).values()].sort((a, b) => a.number - b.number);

const openIn = (world: FakeRowsWorld, repo: string): FakeRowPull[] => pullsIn(world, repo).filter((pull) => stateOf(pull) === "OPEN");

const labelNodes = (labels: string[]): { name: string }[] => labels.map((name) => ({ name }));

const noted = <T>(world: FakeRowsWorld, line: string, read: () => T): T => {
  world.calls.push(line);
  return read();
};

const bodyAndLabelsIn = (world: FakeRowsWorld, repo: string, number: number) => {
  const row = rowIn(world, repo, number);
  return world.rules.bodyless.has(number) ? { labels: labelNodes(row.labels) } : { body: row.body, labels: labelNodes(row.labels) };
};

const rowShapeIn = (world: FakeRowsWorld, repo: string, number: number) => {
  const row = rowIn(world, repo, number);
  const subIssues = world.rules.subIssues.get(number) ?? 0;
  return world.rules.uncarried.has(number) ? { body: row.body, subIssues } : { body: row.body, labels: labelNodes(row.labels), blockedBy: blockedByNodes(world, row), subIssues };
};

const openReviewsIn = (world: FakeRowsWorld, repo: string, limit: number) => openIn(world, repo).slice(0, limit).map((pull): OpenPullReview => (
  { number: pull.number, headRefOid: pull.headRefOid, reviewDecision: pull.reviewDecision ?? null, reviews: [], ...(pull.author === undefined || pull.author === null ? {} : { author: { login: pull.author } }), ...world.rules.reviews.get(pull.number) }));

const closingPullsIn = (world: FakeRowsWorld, repo: string, number: number): ClosingPullRead[] => pullsIn(world, repo)
  .filter((pull) => (pull.closes ?? []).some((closed) => closed.number === number && (closed.repo === undefined || closed.repo === repo)))
  .map((pull) => ({ number: pull.number, state: stateOf(pull), headRefOid: pull.headRefOid ?? `head-${pull.number}` }));

const crossReferencesIn = (world: FakeRowsWorld, repo: string, number: number) => {
  const found = world.rules.crossReferences.get(`${isHome(world, repo) ? world.repo : repo}#${number}`) ?? [];
  if (found instanceof Error) throw found;
  return found;
};

const openFilesListingIn = (world: FakeRowsWorld, repo: string) => {
  const refused = world.rules.listRefused.get(isHome(world, repo) ? world.repo : repo);
  if (refused !== undefined) throw refused;
  return openIn(world, repo).map((pull) => {
    const files = pull.files ?? [];
    const listing = world.rules.listings.get(pull.number);
    return { number: pull.number, changedFiles: listing?.changedFiles ?? files.length, files: (listing?.listed ?? files).map((path) => ({ path })), body: pull.body, labels: labelNodes(pull.labels), ...(pull.headRefName === "" ? {} : { headRefName: pull.headRefName }) };
  });
};

const pullFilePathsIn = (world: FakeRowsWorld, repo: string, number: number): string[] => {
  const refused = world.rules.pagedFilesRefused.get(number);
  if (refused !== undefined) throw refused;
  return [...(pullIn(world, repo, number).files ?? [])];
};

const labelEnsured = (world: FakeRowsWorld, repo: string, name: string): void => {
  if (!world.labelsCreated.includes(name)) world.labelsCreated.push(name);
  world.filing.labelsCreatedIn.push(`${repo}:${name}`);
};

const labelAddedTo = (world: FakeRowsWorld, { repo, number, label }: Parameters<CodeHostRows["addLabelToRowIn"]>[0]): void => {
  const row = rowIn(world, repo, number);
  if (!isLabelKnown(world, label)) throw refusal(`issue edit ${number} --repo ${repo}`, `could not add label: '${label}' not found`);
  if (!row.labels.includes(label)) row.labels.push(label);
};

const rowFactOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "blockedByOf" | "bodyAndLabelsOf" | "rowShapeFactsOf" | "rowCarriesLabel"> => ({
  blockedByOf: ({ repo, number }) => noted(world, `blockedByOf ${repo}#${number}`, () => ({ blockedBy: blockedByNodes(world, rowIn(world, repo, number)) })),
  bodyAndLabelsOf: ({ repo, number }) => noted(world, `bodyAndLabelsOf ${repo}#${number}`, () => bodyAndLabelsIn(world, repo, number)),
  rowShapeFactsOf: ({ repo, number }) => noted(world, `rowShapeFactsOf ${repo}#${number}`, () => rowShapeIn(world, repo, number)),
  rowCarriesLabel: ({ repo, number, label }) => rowIn(world, repo, number).labels.includes(label),
});

const pullOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "openPullReviewsOf" | "commitsOfPull" | "closingPullsOf" | "crossReferencingPullsOf"> => ({
  openPullReviewsOf: ({ repo, limit }) => noted(world, `openPullReviewsOf ${repo} limit ${limit}`, () => openReviewsIn(world, repo, limit)),
  commitsOfPull: ({ repo, number }) => noted(world, `commitsOfPull ${repo}#${number}`, () => world.rules.commits.get(number) ?? []),
  closingPullsOf: ({ repo, number }) => noted(world, `closingPullsOf ${repo}#${number}`, () => closingPullsIn(world, repo, number)),
  crossReferencingPullsOf: ({ repo, number }) => noted(world, `crossReferencingPullsOf ${repo}#${number}`, () => crossReferencesIn(world, repo, number)),
});

const pullFileOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "changedPathsOfPull" | "openPullsWithFilesOf" | "pullFilePathsOf" | "compareShaWithMain"> => ({
  changedPathsOfPull: ({ repo, number }) => noted(world, `changedPathsOfPull ${repo}#${number}`, () => [...(pullIn(world, repo, number).files ?? [])]),
  openPullsWithFilesOf: ({ repo }) => noted(world, `openPullsWithFilesOf ${repo}`, () => openFilesListingIn(world, repo)),
  pullFilePathsOf: ({ repo, number }) => noted(world, `pullFilePathsOf ${repo}#${number}`, () => pullFilePathsIn(world, repo, number)),
  compareShaWithMain: ({ sha }) => world.rules.compare.get(sha) ?? null,
});

const labelOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "ensureLabelIn" | "addLabelToRowIn"> => ({
  ensureLabelIn: ({ repo, name }) => labelEnsured(world, repo, name),
  addLabelToRowIn: (request) => labelAddedTo(world, request),
});

export function rulesOperations(world: FakeRowsWorld): Pick<CodeHostRows, "blockedByOf" | "bodyAndLabelsOf" | "rowShapeFactsOf" | "rowCarriesLabel" | "openPullReviewsOf" | "commitsOfPull" | "closingPullsOf"
  | "crossReferencingPullsOf" | "changedPathsOfPull" | "openPullsWithFilesOf" | "pullFilePathsOf" | "ensureLabelIn" | "addLabelToRowIn" | "compareShaWithMain"> {
  return {
    ...rowFactOperations(world),
    ...pullOperations(world),
    ...pullFileOperations(world),
    ...labelOperations(world),
  };
}

/**
 * The `blockedBy` edge of a row as GitHub answers it: each blocker with the state it is in (a blocker the world does not hold is open).
 * @param world the world the test seeds
 * @param row the row whose blockers are wanted
 */
function blockedByNodes(world: FakeRowsWorld, row: FakeRow): { nodes: { number: number; state: string }[] } {
  return { nodes: row.blockedBy.map((number) => ({ number, state: world.rows.get(number)?.state ?? "OPEN" })) };
}

function rowIn(world: FakeRowsWorld, repo: string, number: number): FakeRow {
  const row = isHome(world, repo) ? world.rows.get(number) : world.foreignRows.get(`${repo}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repo}#${number}`);
  return row;
}

function pullIn(world: FakeRowsWorld, repo: string, number: number): FakeRowPull {
  const pull = pullsIn(world, repo).find((candidate) => candidate.number === number);
  if (pull === undefined) throw new Error(`the fake holds no pull request ${repo}#${number}`);
  return pull;
}
