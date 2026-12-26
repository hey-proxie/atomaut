// @ts-check
import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { ClosingPullRead, OpenPullReview } from "../../contracts/code-host-rows-facts.types.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { WorldRead } from "./code-host-gate.types.ts";
import type { BlockedByEdge, FakeRules, LabelNode } from "./code-host-rules.types.ts";
import { isLabelKnown, refusal } from "../rows/code-host-claim.ts";
import { isClosedUnmerged } from "../pulls/pull-closed.ts";

export const emptyRules = (): FakeRules => ({ otherRepos: new Map(), reviews: new Map(), commits: new Map(), crossReferences: new Map(), subIssues: new Map(), bodyless: new Set(), uncarried: new Set(), listings: new Map(), listRefused: new Map(), pagedFilesRefused: new Map(), compare: new Map() });

const isHome = (world: FakeRowsWorld, repository: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repository);

const stateOf = (pull: FakeRowPull): "OPEN" | "MERGED" | "CLOSED" => (pull.merged ? "MERGED" : (isClosedUnmerged(pull) ? "CLOSED" : "OPEN"));

/**
 * The pull requests of `repository`, in number order.
 * @param world the world the test seeds
 * @param repository the repository whose pull requests are wanted, `owner/name`
 */
const pullsIn = (world: FakeRowsWorld, repository: string): FakeRowPull[] => (isHome(world, repository) ? world.pulls : (world.rules.otherRepos.get(repository) ?? new Map<number, FakeRowPull>())).values().toArray().toSorted((a, b) => a.number - b.number);

const openIn = (world: FakeRowsWorld, repository: string): FakeRowPull[] => pullsIn(world, repository).filter((pull) => stateOf(pull) === "OPEN");

const labelNodes = (labels: string[]): LabelNode[] => labels.map((name) => ({ name }));

const noted = <T>(world: FakeRowsWorld, line: string, read: WorldRead<T>): T => {
  world.calls.push(line);
  return read();
};

const bodyAndLabelsIn = (world: FakeRowsWorld, repository: string, number: number) => {
  const row = rowIn(world, repository, number);
  return world.rules.bodyless.has(number) ? { labels: labelNodes(row.labels) } : { body: row.body, labels: labelNodes(row.labels) };
};

const rowShapeIn = (world: FakeRowsWorld, repository: string, number: number) => {
  const row = rowIn(world, repository, number);
  const subIssues = world.rules.subIssues.get(number) ?? 0;
  return world.rules.uncarried.has(number) ? { body: row.body, subIssues } : { body: row.body, labels: labelNodes(row.labels), blockedBy: blockedByNodes(world, row), subIssues };
};

const openReviewsIn = (world: FakeRowsWorld, repository: string, limit: number) => openIn(world, repository).slice(0, limit).map((pull): OpenPullReview => (
  { number: pull.number, headRefOid: pull.headRefOid, reviewDecision: pull.reviewDecision ?? null, reviews: [], ...(pull.author === undefined || pull.author === null ? {} : { author: { login: pull.author } }), ...world.rules.reviews.get(pull.number) }));

const closingPullsIn = (world: FakeRowsWorld, repository: string, number: number): ClosingPullRead[] => pullsIn(world, repository)
  .filter((pull) => (pull.closes ?? []).some((closed) => closed.number === number && (closed.repo === undefined || closed.repo === repository)))
  .map((pull) => ({ number: pull.number, state: stateOf(pull), headRefOid: pull.headRefOid ?? `head-${pull.number}` }));

const crossReferencesIn = (world: FakeRowsWorld, repository: string, number: number) => {
  const found = world.rules.crossReferences.get(`${isHome(world, repository) ? world.repo : repository}#${number}`) ?? [];
  if (Error.isError(found)) throw found;
  return found;
};

const openFilesListingIn = (world: FakeRowsWorld, repository: string) => {
  const refused = world.rules.listRefused.get(isHome(world, repository) ? world.repo : repository);
  if (refused !== undefined) throw refused;
  return openIn(world, repository).map((pull) => {
    const files = pull.files ?? [];
    const listing = world.rules.listings.get(pull.number);
    return { number: pull.number, changedFiles: listing?.changedFiles ?? files.length, files: (listing?.listed ?? files).map((path) => ({ path })), body: pull.body, labels: labelNodes(pull.labels), ...(pull.headRefName === "" ? {} : { headRefName: pull.headRefName }) };
  });
};

const pullFilePathsIn = (world: FakeRowsWorld, repository: string, number: number): string[] => {
  const refused = world.rules.pagedFilesRefused.get(number);
  if (refused !== undefined) throw refused;
  return [...(pullIn(world, repository, number).files ?? [])];
};

const labelEnsured = (world: FakeRowsWorld, repository: string, name: string): void => {
  if (!world.labelsCreated.includes(name)) world.labelsCreated.push(name);
  world.filing.labelsCreatedIn.push(`${repository}:${name}`);
};

const labelAddedTo = (world: FakeRowsWorld, { repo: repository, number, label }: Parameters<CodeHostRows["addLabelToRowIn"]>[0]): void => {
  const row = rowIn(world, repository, number);
  if (!isLabelKnown(world, label)) throw refusal(`issue edit ${number} --repo ${repository}`, `could not add label: '${label}' not found`);
  if (!row.labels.includes(label)) row.labels.push(label);
};

const rowFactOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "blockedByOf" | "bodyAndLabelsOf" | "rowShapeFactsOf" | "hasRowLabel"> => ({
  blockedByOf: ({ repo: repository, number }) => noted(world, `blockedByOf ${repository}#${number}`, () => ({ blockedBy: blockedByNodes(world, rowIn(world, repository, number)) })),
  bodyAndLabelsOf: ({ repo: repository, number }) => noted(world, `bodyAndLabelsOf ${repository}#${number}`, () => bodyAndLabelsIn(world, repository, number)),
  rowShapeFactsOf: ({ repo: repository, number }) => noted(world, `rowShapeFactsOf ${repository}#${number}`, () => rowShapeIn(world, repository, number)),
  hasRowLabel: ({ repo: repository, number, label }) => rowIn(world, repository, number).labels.includes(label),
});

const pullOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "openPullReviewsOf" | "commitsOfPull" | "closingPullsOf" | "crossReferencingPullsOf"> => ({
  openPullReviewsOf: ({ repo: repository, limit }) => noted(world, `openPullReviewsOf ${repository} limit ${limit}`, () => openReviewsIn(world, repository, limit)),
  commitsOfPull: ({ repo: repository, number }) => noted(world, `commitsOfPull ${repository}#${number}`, () => world.rules.commits.get(number) ?? []),
  closingPullsOf: ({ repo: repository, number }) => noted(world, `closingPullsOf ${repository}#${number}`, () => closingPullsIn(world, repository, number)),
  crossReferencingPullsOf: ({ repo: repository, number }) => noted(world, `crossReferencingPullsOf ${repository}#${number}`, () => crossReferencesIn(world, repository, number)),
});

const pullFileOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "changedPathsOfPull" | "openPullsWithFilesOf" | "pullFilePathsOf" | "compareShaWithMain"> => ({
  changedPathsOfPull: ({ repo: repository, number }) => noted(world, `changedPathsOfPull ${repository}#${number}`, () => [...(pullIn(world, repository, number).files ?? [])]),
  openPullsWithFilesOf: ({ repo: repository }) => noted(world, `openPullsWithFilesOf ${repository}`, () => openFilesListingIn(world, repository)),
  pullFilePathsOf: ({ repo: repository, number }) => noted(world, `pullFilePathsOf ${repository}#${number}`, () => pullFilePathsIn(world, repository, number)),
  compareShaWithMain: ({ sha }) => world.rules.compare.get(sha) ?? null,
});

const labelOperations = (world: FakeRowsWorld): Pick<CodeHostRows, "ensureLabelIn" | "addLabelToRowIn"> => ({
  ensureLabelIn: ({ repo: repository, name }) => labelEnsured(world, repository, name),
  addLabelToRowIn: (request) => labelAddedTo(world, request),
});

export function rulesOperations(world: FakeRowsWorld): Pick<CodeHostRows, "blockedByOf" | "bodyAndLabelsOf" | "rowShapeFactsOf" | "hasRowLabel" | "openPullReviewsOf" | "commitsOfPull" | "closingPullsOf"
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
function blockedByNodes(world: FakeRowsWorld, row: FakeRow): BlockedByEdge {
  return { nodes: row.blockedBy.map((number) => ({ number, state: world.rows.get(number)?.state ?? "OPEN" })) };
}

function rowIn(world: FakeRowsWorld, repository: string, number: number): FakeRow {
  const row = isHome(world, repository) ? world.rows.get(number) : world.foreignRows.get(`${repository}#${number}`);
  if (row === undefined) throw new Error(`the fake holds no row ${repository}#${number}`);
  return row;
}

function pullIn(world: FakeRowsWorld, repository: string, number: number): FakeRowPull {
  const pull = pullsIn(world, repository).find((candidate) => candidate.number === number);
  if (pull === undefined) throw new Error(`the fake holds no pull request ${repository}#${number}`);
  return pull;
}
