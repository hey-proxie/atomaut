// @ts-check
/**
 * The fake's GitHub-as-tracker operations: it reads and writes rows, their comments, the board and the incidents.
 */

import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import { adapterOver, iso, rowOf } from "../rows/code-host-rows-port.ts";
import { fakeRow } from "./fake-row.ts";

/**
 * The operations that read and write rows, comments, incidents and the board.
 * @param world the world the operations read and write
 */
export function trackerOperations(world: FakeRowsWorld): Pick<CodeHostRows, "ticketAdapter" | "keyedCommentsOf" | "postRowComment" | "createRow" | "editComment" | "closeRowWithComment" | "commentsSince" | "commentOnIssue"
  | "ensureTriageLabel" | "isIssueOnBoard" | "boardItemOf" | "boardFiledRow" | "openIncidentsOf" | "closedIncidentsOf" | "createIncident" | "closeIncident"> {
  return {
    ...rowAndCommentOperations(world),
    ...boardAndIncidentOperations(world),
  };
}

function rowAndCommentOperations(world: FakeRowsWorld): Pick<CodeHostRows, "ticketAdapter" | "keyedCommentsOf" | "postRowComment" | "createRow" | "editComment" | "closeRowWithComment" | "commentsSince" | "commentOnIssue"> {
  return {
    ticketAdapter: ({ scope }) => adapterOver(world, scope),
    keyedCommentsOf: ({ row, marker, since }) => rowOf(world, row).comments.filter((c) => c.body.startsWith(marker) && Date.parse(c.createdAt) >= Date.parse(since)).map(({ id, body }) => ({ id, body })),
    postRowComment: postRowCommentOf(world),
    createRow: createRowOf(world),
    editComment: editCommentOf(world),
    closeRowWithComment: ({ row, comment: text }) => closeWith(world, row, text),
    commentsSince: commentsSinceOf(world),
    commentOnIssue: commentOnIssueOf(world),
  };
}

function boardAndIncidentOperations(world: FakeRowsWorld): Pick<CodeHostRows, "ensureTriageLabel" | "isIssueOnBoard" | "boardItemOf" | "boardFiledRow" | "openIncidentsOf" | "closedIncidentsOf" | "createIncident" | "closeIncident"> {
  return {
    ensureTriageLabel: ({ label }) => { if (!world.labelsCreated.includes(label)) world.labelsCreated.push(label); },
    isIssueOnBoard: (number) => rowOf(world, number).onBoard,
    boardItemOf: (number) => (rowOf(world, number).onBoard ? { project: { number: 1 }, fieldValueByName: { name: rowOf(world, number).boardStatus ?? undefined } } : undefined),
    boardFiledRow: boardFiledRowOf(world),
    openIncidentsOf: () => incidentsOf(world, "OPEN").map((row) => ({ number: row.number, title: row.title, createdAt: row.createdAt, body: row.body })),
    closedIncidentsOf: () => incidentsOf(world, "CLOSED").map((row) => ({ number: row.number, body: row.body })),
    createIncident: (_tracker, { title, body }) => { const row = fakeRow(world, world.nextNumber, { title, body, labels: ["incident"] }); world.rows.set(world.takeNumber(), row); },
    closeIncident: (_tracker, { number, comment }) => closeWith(world, number, comment),
  };
}

function postRowCommentOf(world: FakeRowsWorld): CodeHostRows["postRowComment"] {
  return ({ repo, row, body }) => {
    const foreign = repo === world.repo ? undefined : world.foreignRows.get(`${repo}#${row}`);
    if (foreign === undefined) commentOnRow(world, row, body);
    else foreign.comments.push({ id: world.takeCommentId(), body, createdAt: iso(world) });
  };
}

function createRowOf(world: FakeRowsWorld): CodeHostRows["createRow"] {
  return ({ title, labels, body }) => {
    const number = world.takeNumber();
    world.rows.set(number, fakeRow(world, number, { title, labels: [...labels], body }));
    return number;
  };
}

function editCommentOf(world: FakeRowsWorld): CodeHostRows["editComment"] {
  return ({ repo, id, body }) => {
    const refused = world.failures.get(`editComment ${repo}`);
    if (refused !== undefined) throw refused;
    const found = world.rows.values().flatMap((row) => row.comments).find((c) => c.id === id);
    if (found === undefined) throw new Error(`the fake holds no comment ${id}`);
    found.body = body;
  };
}

function commentsSinceOf(world: FakeRowsWorld): CodeHostRows["commentsSince"] {
  return ({ repo, since }) => {
    world.calls.push(`commentsSince ${repo}`);
    if (world.failures.has(`commentsSince ${repo}`)) return null;
    return world.rows.values().flatMap((row) => row.comments.filter((c) => Date.parse(c.createdAt) >= since).map((c) => ({ body: c.body, created_at: c.createdAt, issue_url: `https://api.github.com/repos/${world.repo}/issues/${row.number}` }))).toArray();
  };
}

function commentOnIssueOf(world: FakeRowsWorld): CodeHostRows["commentOnIssue"] {
  return ({ repo, issue, body }) => {
    const foreign = repo === world.repo ? undefined : world.foreignRows.get(`${repo}#${issue}`);
    if (foreign === undefined) commentOnRow(world, Number(issue), body);
    else foreign.comments.push({ id: world.takeCommentId(), body, createdAt: iso(world) });
  };
}

function boardFiledRowOf(world: FakeRowsWorld): CodeHostRows["boardFiledRow"] {
  return ({ number, status, labels }) => {
    const row = rowOf(world, number);
    row.onBoard = true;
    row.boardStatus = status;
    row.labels.push(...labels.filter((label) => !row.labels.includes(label)));
  };
}

function commentOnRow(world: FakeRowsWorld, number: number, body: string): void {
  rowOf(world, number).comments.push({ id: world.takeCommentId(), body, createdAt: iso(world) });
}

/**
 * Closes a row with a last comment.
 * @param world the world the row is in
 * @param number the row to close
 * @param text the last comment the row gets
 */
function closeWith(world: FakeRowsWorld, number: number, text: string): void {
  const row = rowOf(world, number);
  row.comments.push({ id: world.takeCommentId(), body: text, createdAt: iso(world) });
  row.state = "CLOSED";
  row.closedAt = iso(world);
}

function incidentsOf(world: FakeRowsWorld, state: "OPEN" | "CLOSED") {
  return world.rows.values().filter((row) => row.state === state && row.labels.includes("incident")).toArray();
}
