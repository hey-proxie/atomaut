// @ts-check
/**
 * The reads of tickets: a scope read on its own (the Assignee row's page, a project's), the workspace's search, the key's own tickets and their parents.
 */
import { hasFeatures } from "../../plugins/has-features.ts";
import type { ProjectView, ReadBoard, ReadSeams } from "../read-routes.types.ts";
import { pageView, readClaims, withTaken } from "./claims.ts";

/**
 * The reads of a scope read on its own: the Assignee row's page of tickets, and the tracker's projects and the picker's page of them (A11-378).
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
export async function scopeReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path, query } = seams;
  if (method === "GET" && path === "/api/tickets" && query.has("assignee")) return assigneePageRead(board, query);
  if (method === "GET" && path === "/api/projects") return projectsRead(board);
  if (method === "GET" && path === "/api/tickets" && query.has("project")) return projectPageRead(board, query);
  return undefined;
}

/**
 * One page of the scope the Assignee row chose, with the cursor of the next: Anyone and Unassigned can hold thousands of tickets, past what one answer carries.
 *
 * @param board the board being read
 * @param query the request's query
 * @returns the page, or the 404 saying a scope is not read on its own
 */
async function assigneePageRead(board: ReadBoard, query: URLSearchParams): Promise<[number, unknown]> {
  const { source } = board;
  if (!board.scopesOnDemand() || !hasFeatures(source, "scoped")) return [404, { error: "this instance lists every ticket it has at once, so a scope is not read on its own" }];
  return [200, await pageView(board, await source.scoped(query.get("assignee") ?? "", query.get("after")))];
}

/**
 * The tracker's projects, or the 404 saying this instance does not read a project at a time.
 *
 * @param board the board being read
 * @returns the answer
 */
async function projectsRead(board: ReadBoard): Promise<[number, unknown]> {
  const { source } = board;
  if (!board.isProjectsOnDemand() || !hasFeatures(source, "projects")) return [404, { error: "this instance does not read a project at a time: its list is tickets.pick's, or its tracker cannot list projects" }];
  const projects: readonly ProjectView[] = await source.projects();
  return [200, projects];
}

/**
 * One page of the project the picker chose (A11-378), with the cursor of the next.
 *
 * @param board the board being read
 * @param query the request's query
 * @returns the page, or the 404 saying a project is not read at a time
 */
async function projectPageRead(board: ReadBoard, query: URLSearchParams): Promise<[number, unknown]> {
  const { source } = board;
  if (!board.isProjectsOnDemand() || !hasFeatures(source, "projectPage")) return [404, { error: "this instance does not read a project at a time: its list is tickets.pick's, or its tracker cannot list projects" }];
  return [200, await pageView(board, await source.projectPage(query.get("project") ?? "", query.get("after")))];
}

/**
 * The reads of what the board lists: the workspace's search, the key's own tickets and the parents of the listed ones.
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
export async function listingReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path, query } = seams;
  if (method === "GET" && path === "/api/search") return searchRead(board, query);
  if (method === "GET" && path === "/api/tickets") return listedTicketsRead(board);
  if (method === "GET" && path === "/api/parents") return parentsRead(board);
  return undefined;
}

/**
 * The whole workspace's open tickets that match, whoever holds them and whatever their project (A11-378). `closed=1` (A11-476) finds completed, canceled and duplicate tickets too, for a person's session that checks whether work was already done. They are known to the board as a listed ticket is, so one can be queued.
 *
 * @param board the board being read
 * @param query the request's query
 * @returns the tickets found, or the 404 saying the tracker cannot search
 */
async function searchRead(board: ReadBoard, query: URLSearchParams): Promise<[number, unknown]> {
  const { source } = board;
  if (!board.searchable() || !hasFeatures(source, "search")) return [404, { error: "this instance's tracker cannot search, so the Pick view filters only the tickets it lists" }];
  const found = await source.search(query.get("q") ?? "", query.get("closed") === "1" ? { closed: true } : {});
  const page = await pageView(board, { tickets: found, next: null });
  return [200, page.tickets];
}

/**
 * The key's own tickets, each known to the board from here, so it can be queued, with the claim of an in-work one read.
 *
 * @param board the board being read
 * @returns the tickets, each with `taken` where it holds
 */
async function listedTicketsRead(board: ReadBoard): Promise<[number, unknown]> {
  const { source, known } = board;
  const tickets = await source.assigned();
  known.tickets = new Map(tickets.map((ticket) => [ticket.key, ticket]));
  known.claims = new Map();
  await readClaims(board, tickets);
  return [200, tickets.map((ticket) => withTaken(board, ticket))];
}

/**
 * The parents of the listed tickets that are not listed themselves, so the Pick list can nest under them whatever scope it shows. One the tracker cannot read is left out, and its children stand on their own.
 *
 * @param board the board being read
 * @returns the parents read
 */
async function parentsRead(board: ReadBoard): Promise<[number, unknown]> {
  const { source, known } = board;
  const missing = [...new Set(known.tickets.values().toArray().flatMap((t) => (t.parent && !known.tickets.has(t.parent) ? [t.parent] : [])))];
  const read = await Promise.allSettled(missing.map((key) => source.read(key)));
  return [200, read.flatMap((r) => (r.status === "fulfilled" && r.value !== null ? [r.value] : []))];
}
