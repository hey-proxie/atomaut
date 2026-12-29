/** The rows and pull requests listed, and the issues paged. */

import type { BoardIssueNode, ListedRow } from "../../../contracts/code-host-rows/answer-shapes.types.ts";
import type { FakeRow, FakeRowPull, FakeRowsWorld } from "../../code-host-rows.ts";
import { isClosedUnmerged } from "../../pulls/pull-closed.ts";
import type { ListedExtras, Operations } from "../code-host-board.types.ts";
import { isHome, onlyAsked, reachOf, rowsOf } from "./board-world.ts";

/**
 * A row as the board's issues page states it (GraphQL: labels and milestone as nodes).
 * @param world the world a test seeds
 * @param repository the repository the row is in
 * @param row the row to state
 */
const issueNode = (world: FakeRowsWorld, repository: string, row: FakeRow): BoardIssueNode => ({
  number: row.number, title: row.title, state: row.state, createdAt: row.createdAt, closedAt: row.closedAt, url: `https://github.com/${repository}/issues/${row.number}`,
  labels: { totalCount: row.labels.length, nodes: row.labels.map((name) => ({ name })) }, milestone: row.milestone ?? null,
});

const PAGE = 100;

export function listingReadings(world: FakeRowsWorld): Pick<Operations, "issuePageOf" | "rowsListedIn" | "pullsListedIn"> {
  return {
    issuePageOf: issuePageReading(world),
    rowsListedIn: rowsListedReading(world),
    pullsListedIn: pullsListedReading(world),
  };
}

function issuePageReading(world: FakeRowsWorld): Operations["issuePageOf"] {
  const reach = reachOf(world);
  return ({ repo, after }) => {
    reach(repo);
    const rows = rowsOf(world, repo).toSorted((a, b) => a.number - b.number);
    const from = after === null ? 0 : Number(after);
    const nodes = rows.slice(from, from + PAGE).map((row) => issueNode(world, repo, row));
    const next = from + PAGE;
    return { data: { repository: { issues: { totalCount: rows.length, pageInfo: { hasNextPage: next < rows.length, endCursor: next < rows.length ? String(next) : null }, nodes } } } };
  };
}

function rowsListedReading(world: FakeRowsWorld): Operations["rowsListedIn"] {
  const reach = reachOf(world);
  return ({ repo, state, limit, fields }) => {
    reach(repo, `rowsListedIn ${state}`);
    return rowsOf(world, repo).filter((row) => row.state === state.toUpperCase()).toSorted((a, b) => b.number - a.number).slice(0, limit).map((row) => listed(world, row, fields));
  };
}

function pullsListedReading(world: FakeRowsWorld): Operations["pullsListedIn"] {
  const reach = reachOf(world);
  const board = world.reports.board;
  const pullsOf = (repository: string): FakeRowPull[] => (isHome(world, repository) ? world.pulls.values().toArray() : board.pullsByRepo.get(repository) ?? []);
  return ({ repo, state, limit, fields }) => {
    reach(repo, `pullsListedIn ${state}`);
    return pullsOf(repo).filter((pull) => (state === "merged" ? pull.merged : !pull.merged && !isClosedUnmerged(pull))).toSorted((a, b) => b.number - a.number).slice(0, limit)
      .map((pull) => onlyAsked(listedPull(pull), fields));
  };
}

/** `pull` with the fields a listing of pull requests can name. */
function listedPull(pull: FakeRowPull): ListedRow {
  return { number: pull.number, ...(pull.title !== undefined && { title: pull.title }), body: pull.body, ...(pull.mergedAt !== null && { mergedAt: pull.mergedAt }), headRefName: pull.headRefName, labels: pull.labels.map((name) => ({ name })) };
}

/**
 * A row as `gh issue list --json` states it, for the fields a caller names.
 * @param world the world a test seeds
 * @param row the row to state
 * @param fields the comma-separated fields the caller names
 */
function listed(world: FakeRowsWorld, row: FakeRow, fields: string): ListedRow {
  const all: ListedRow & ListedExtras = {
    number: row.number, title: row.title, body: row.body, state: row.state, createdAt: row.createdAt, ...(row.closedAt !== null && { closedAt: row.closedAt }), labels: row.labels.map((name) => ({ name })),
    comments: row.comments.map((c) => ({ id: c.id, body: c.body, createdAt: c.createdAt, author: { login: c.author ?? "" }, url: `https://github.com/${world.repo}/issues/${row.number}#issuecomment-${c.id}` })),
    blockedBy: { totalCount: row.blockedBy.length, nodes: row.blockedBy.map((number) => ({ number, state: world.rows.get(number)?.state ?? "OPEN" })) }, stateReason: world.misc.stateReasons.get(row.number) ?? undefined, url: `https://github.com/${world.repo}/issues/${row.number}`,
    subIssuesSummary: { total: 0, completed: 0, percentCompleted: 0 },
  };
  return onlyAsked(all, fields);
}
