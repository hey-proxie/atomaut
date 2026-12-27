// @ts-check
import { presentFields } from "../../../lib/present-fields.ts";
import type { ClosingReference, ListedIssue, ListedIssueField, ListedPull, ListedPullField } from "../../contracts/code-host-rows-audit.types.ts";

import type { FakeRow, FakeRowPull, FakeRowsWorld } from "../code-host-rows.ts";
import { isClosedUnmerged } from "../pulls/pull-closed.ts";
import type { AskedOperation, ClosingReferencesAnswer, FakeAudit, Operations, Listings, Facts, Heartbeat } from "./code-host-audit.types.ts";

export const emptyAudit = (): FakeAudit => ({ reportedOpen: new Map(), reopenedAt: new Map(), milestones: new Map(), blockedByAdded: new Map(), variables: new Map() });

const isHome = (world: FakeRowsWorld, repository: string): boolean => ["", "{owner}/{repo}", world.repo].includes(repository);

const foreignRowsOf = (world: FakeRowsWorld, repository: string): FakeRow[] => [...world.foreignRows].filter(([key]) => key.startsWith(`${repository}#`)).map(([, row]) => row);

const rowNamed = (world: FakeRowsWorld, repository: string, number: number): FakeRow => {
  const row = rowsOf(world, repository).find((candidate) => candidate.number === number);
  if (row === undefined) throw new Error(`the fake holds no row ${repository}#${number}`);
  return row;
};

/**
 * The rows of `repository`: the world's own, or those a test seeded for another repository (`holdRepository`). A repository the world holds nothing for is a refused read, never an empty one: "could not ask" is not "nothing is open".
 * @param world the world whose rows are read
 * @param repository the repository the rows are of
 */
function rowsOf(world: FakeRowsWorld, repository: string): FakeRow[] {
  if (isHome(world, repository)) return world.rows.values().toArray();
  const foreign = foreignRowsOf(world, repository);
  if (foreign.length === 0 && !world.reports.health.foreignPulls.has(repository)) throw new Error(`the fake holds no rows of ${repository}`);
  return foreign;
}

const stateOfPull = (pull: FakeRowPull): "OPEN" | "MERGED" | "CLOSED" => (pull.merged ? "MERGED" : (isClosedUnmerged(pull) ? "CLOSED" : "OPEN"));

/**
 * The pull requests that resolve as closing `number` of `repository`.
 * @param world the world whose pull requests are read
 * @param repository the repository the row is in
 * @param number the row the pull requests close
 */
const closingPullsOf = (world: FakeRowsWorld, repository: string, number: number): FakeRowPull[] =>
  pullsOf(world, repository).filter((pull) => (pull.closes ?? []).some((closed) => closed.number === number && (closed.repo ?? repository) === repository));

function pullsOf(world: FakeRowsWorld, repository: string): FakeRowPull[] {
  if (isHome(world, repository)) return world.pulls.values().toArray();
  const held = world.reports.health.foreignPulls.get(repository);
  if (held === undefined) throw new Error(`the fake holds no pull requests of ${repository}`);
  return held;
}

/**
 * A row's `state` as GitHub's listing words it for `--state`: every row for `all`.
 * @param row the row to test
 * @param state the `--state` the listing asks for
 */
const isInState = (row: FakeRow, state: "open" | "closed" | "all"): boolean => state === "all" || row.state === state.toUpperCase();

/**
 * Pull requests by `--state` as `gh pr list` has it: a closed pull request is one that closed without merging.
 * @param pull the pull request to test
 * @param state the `--state` the listing asks for
 */
const isPullInState = (pull: FakeRowPull, state: "open" | "closed"): boolean => (state === "open" ? stateOfPull(pull) === "OPEN" : stateOfPull(pull) === "CLOSED");

export function auditOperations(world: FakeRowsWorld): Operations {
  return { ...listings(world), ...facts(world), ...heartbeat(world) };
}

/**
 * The tick's heartbeat: what it wrote is `world.tail.audit`.
 * @param world the world whose audit section the tick writes
 */
function heartbeat(world: FakeRowsWorld): Heartbeat {
  const audit = world.tail.audit;
  return {
    writeHeartbeatVariable({ repo, variable, value }) {
      asked({ world, operation: "writeHeartbeatVariable", repo });
      audit.variables.set(`${repo}/${variable}`, value);
    },
  };
}

/**
 * Records the call (the operation and what it is about), then refuses it with the error the world holds for the operation, for all repositories or for `repo` alone.
 * @param options the call: the world it is recorded in, the operation asked, and what it is about
 * @param options.world the world whose calls are recorded and whose failures are checked
 * @param options.operation the name of the operation asked
 * @param options.repo the repository the operation is about
 * @param options.number the row the operation is about, if any
 */
function asked({ world, operation, repo, number }: AskedOperation): void {
  world.calls.push(`${operation} ${repo}${number === undefined ? "" : `#${number}`}`);
  const refused = world.failures.get(`${operation} ${repo}`) ?? world.failures.get(operation);
  if (refused !== undefined) throw refused;
}

/**
 * The reads of one row, one milestone or one edge.
 * @param world the world the reads read from
 */
function facts(world: FakeRowsWorld): Facts {
  return {
    newestLabeledAtOf: newestLabeledAtOf(world),
    newestCommentAtOf: newestCommentAtOf(world),
    milestoneDescriptionOf: milestoneDescriptionOf(world),
    blockedByAddedAtOf: blockedByAddedAtOf(world),
    stockTimelineEventsOf: stockTimelineEventsOf(world),
    rowLabelsAndStateOf: rowLabelsAndStateOf(world),
    mergedClosersOf: mergedClosersOf(world),
    closedAtOf: closedAtOf(world),
  };
}

function newestLabeledAtOf(world: FakeRowsWorld): Facts["newestLabeledAtOf"] {
  return ({ repo, number, label }) => {
    asked({ world, operation: "newestLabeledAtOf", repo, number });
    const events = world.gate.events.get(number) ?? [];
    if (Error.isError(events)) throw events;
    return events.findLast((event) => event.event === "labeled" && event.label === label)?.at ?? null;
  };
}

function newestCommentAtOf(world: FakeRowsWorld): Facts["newestCommentAtOf"] {
  return ({ repo, number }) => {
    asked({ world, operation: "newestCommentAtOf", repo, number });
    return rowNamed(world, repo, number).comments.at(-1)?.createdAt ?? null;
  };
}

function milestoneDescriptionOf(world: FakeRowsWorld): Facts["milestoneDescriptionOf"] {
  const audit = world.tail.audit;
  return ({ repo, title }) => {
    asked({ world, operation: "milestoneDescriptionOf", repo });
    return audit.milestones.get(repo)?.find((milestone) => milestone.title === title)?.description ?? null;
  };
}

function blockedByAddedAtOf(world: FakeRowsWorld): Facts["blockedByAddedAtOf"] {
  const audit = world.tail.audit;
  return ({ repo, holder, blocker }) => {
    asked({ world, operation: "blockedByAddedAtOf", repo, number: holder });
    return audit.blockedByAdded.get(`${repo}#${holder}->${blocker}`) ?? null;
  };
}

function stockTimelineEventsOf(world: FakeRowsWorld): Facts["stockTimelineEventsOf"] {
  return ({ repo, number }) => {
    asked({ world, operation: "stockTimelineEventsOf", repo, number });
    rowNamed(world, repo, number);
    const events = world.gate.events.get(number) ?? [];
    if (Error.isError(events)) throw events;
    return events.map((event) => ({ event: event.event, created_at: event.at, label: { name: event.label } }));
  };
}

function rowLabelsAndStateOf(world: FakeRowsWorld): Facts["rowLabelsAndStateOf"] {
  return ({ repo, number }) => {
    asked({ world, operation: "rowLabelsAndStateOf", repo, number });
    const row = rowNamed(world, repo, number);
    return { labels: [...row.labels], state: row.state };
  };
}

function mergedClosersOf(world: FakeRowsWorld): Facts["mergedClosersOf"] {
  return ({ repo, number }) => {
    asked({ world, operation: "mergedClosersOf", repo, number });
    rowNamed(world, repo, number);
    return closingPullsOf(world, repo, number).filter((pull) => pull.merged && pull.mergedAt !== null).map((pull) => ({ number: pull.number, mergedAt: pull.mergedAt as string }));
  };
}

function closedAtOf(world: FakeRowsWorld): Facts["closedAtOf"] {
  return ({ repo, number }) => {
    asked({ world, operation: "closedAtOf", repo, number });
    const at = Date.parse(String(rowNamed(world, repo, number).closedAt));
    return Number.isFinite(at) ? at : null;
  };
}

/**
 * The listings the audit walks and the reads of what closes what.
 * @param world the world the listings read from
 */
function listings(world: FakeRowsWorld): Listings {
  return {
    reportedOpenIssueNumbersOf: reportedOpenIssueNumbersOf(world),
    issueListingOf: issueListingOf(world),
    pullListingOf: pullListingOf(world),
    closingReferencesOf: closingReferencesOf(world),
    latestReopenedAtOf: latestReopenedAtOf(world),
    closingIssueReferencesOf: closingIssueReferencesOf(world),
  };
}

function reportedOpenIssueNumbersOf(world: FakeRowsWorld): Listings["reportedOpenIssueNumbersOf"] {
  const audit = world.tail.audit;
  return ({ repo }) => {
    asked({ world, operation: "reportedOpenIssueNumbersOf", repo });
    return { numbers: audit.reportedOpen.get(repo) ?? rowsOf(world, repo).filter((row) => row.state === "OPEN").map((row) => row.number) };
  };
}

function issueListingOf(world: FakeRowsWorld): Listings["issueListingOf"] {
  return ({ repo, state, limit, fields, milestone }) => {
    asked({ world, operation: "issueListingOf", repo });
    const held = rowsOf(world, repo).filter((row) => isInState(row, state) && (milestone === undefined || row.milestone?.title === milestone));
    return { rows: held.slice(0, limit).map((row) => listedIssue(world, row, fields)) };
  };
}

function pullListingOf(world: FakeRowsWorld): Listings["pullListingOf"] {
  return ({ repo, state, limit, fields }) => {
    asked({ world, operation: "pullListingOf", repo });
    return { rows: pullsOf(world, repo).filter((pull) => isPullInState(pull, state)).slice(0, limit).map((pull) => listedPull(pull, fields)) };
  };
}

function closingReferencesOf(world: FakeRowsWorld): Listings["closingReferencesOf"] {
  return ({ repo, numbers }) => {
    asked({ world, operation: "closingReferencesOf", repo });
    return closingReferences(world, repo, numbers);
  };
}

function latestReopenedAtOf(world: FakeRowsWorld): Listings["latestReopenedAtOf"] {
  const audit = world.tail.audit;
  return ({ repo, numbers }) => {
    asked({ world, operation: "latestReopenedAtOf", repo });
    const missing = numbers.find((number) => rowsOf(world, repo).every((row) => row.number !== number));
    if (missing !== undefined) return { unreadable: `issue #${missing} is missing from the reopen-history response -- refusing to guess. Got: null` };
    return { reopenedAt: new Map(numbers.map((number) => [number, audit.reopenedAt.get(`${repo}#${number}`) ?? null])) };
  };
}

function closingIssueReferencesOf(world: FakeRowsWorld): Listings["closingIssueReferencesOf"] {
  return ({ repo, numbers }) => {
    asked({ world, operation: "closingIssueReferencesOf", repo });
    const pulls = pullsOf(world, repo);
    const missing = numbers.find((number) => pulls.every((pull) => pull.number !== number));
    if (missing !== undefined) return { unreadable: `PR #${missing} is missing from the closing-issue-references response -- refusing to guess. Got: null` };
    return { references: new Map(numbers.map((number) => [number, (pulls.find((pull) => pull.number === number)?.closes ?? []).map((closed) => closed.number)])) };
  };
}

/**
 * The fields asked for of a row, projected from what the fake holds.
 * @param world the world whose blockers and milestones are read
 * @param row the row to project
 * @param fields the fields the listing asks for
 */
function listedIssue(world: FakeRowsWorld, row: FakeRow, fields: readonly ListedIssueField[]): ListedIssue {
  const blockers = row.blockedBy.map((number) => ({ number, state: world.rows.get(number)?.state ?? "OPEN" }));
  const all = presentFields<ListedIssue>({ number: row.number, title: row.title, body: row.body, labels: [...row.labels], state: row.state, closedAt: row.closedAt, stateReason: world.misc.stateReasons.get(row.number) ?? null,
    ...(row.blockedByUnread === true ? {} : { blockedBy: { totalCount: blockers.length, nodes: blockers } }) });
  return carriedOf(all, fields);
}

function listedPull(pull: FakeRowPull, fields: readonly ListedPullField[]): ListedPull {
  const all = presentFields<ListedPull>({ number: pull.number, body: pull.body, headRefName: pull.headRefName, mergedAt: pull.mergedAt });
  return carriedOf(all, fields);
}

/**
 * The `fields` of `row` that it carries, one it has none of left out.
 * @param row everything the fake holds of a row or a pull request
 * @param fields the fields the listing asks for
 */
function carriedOf<Row extends object>(row: Row, fields: readonly (keyof Row)[]): Row {
  const carried = presentFields<Row>(row);
  return Object.fromEntries(fields.filter((field) => Object.hasOwn(carried, field)).map((field) => [field, carried[field]])) as Row;
}

/**
 * What `references` reads for each number from the pull requests of `repository` that close it, or the first number the world holds no row for.
 * @param world the world whose rows and pull requests are read
 * @param repository the repository the rows and pull requests are of
 * @param numbers the rows to read references for
 */
function closingReferences(world: FakeRowsWorld, repository: string, numbers: number[]): ClosingReferencesAnswer {
  const references = new Map<number, ClosingReference[]>();
  for (const number of numbers) {
    if (rowsOf(world, repository).every((row) => row.number !== number)) return { unreadable: `issue #${number} is missing from the closing-references response -- refusing to guess. Got: null` };
    references.set(number, closingPullsOf(world, repository, number).map((pull) => ({ number: pull.number, state: stateOfPull(pull), mergedAt: pull.mergedAt })));
  }
  return { references };
}
