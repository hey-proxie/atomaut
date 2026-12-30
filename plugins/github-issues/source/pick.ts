import type { TicketSource } from "../../../src/plugins/contracts/tracker.types.ts";
import type { ScopePage, SearchOptions, Ticket } from "../../../src/plugins/contracts/tracker-records.types.ts";
import { fetchAllPages, PAGE_SIZE } from "../client.ts";
import type { IssueJson } from "../index.types.ts";
import { fetchTicketsOf } from "../issues.ts";
import { isOpenType } from "../mapping.ts";
import type { IssueSearchPage } from "./pick.types.ts";
import type { Scope } from "./scope.types.ts";

const SEARCH_PAGE = 50;

/**
 * The open tickets of the repository a list query narrows (`&assignee=...`, `&milestone=...`), every page of them.
 * @param scope the repository's shared reads and writes
 * @param query the list query's extra narrowing, after `state=open`
 */
const fetchOpenTickets = async (scope: Scope, query: string): Promise<Ticket[]> => fetchTicketsOf(scope.at, await fetchAllPages<IssueJson>(scope.at.client, `${scope.base}/issues?state=open${query}`));

/**
 * The Pick view's reads: the list, the viewer, the milestones as projects, and search.
 * @param scope the repository's shared reads and writes
 */
export function pickOperations(scope: Scope): Required<Pick<TicketSource, "assigned" | "viewer" | "me" | "projects" | "projectPage" | "search">> {
  return {
    assigned: assignedOperation(scope),
    viewer: () => scope.fetchLogin(),
    me: meOperation(scope),
    projects: projectsOperation(scope),
    projectPage: (project, after) => fetchMilestonePage(scope, project, after),
    search: searchOperation(scope),
  };
}

function projectsOperation(scope: Scope): NonNullable<Required<TicketSource>["projects"]> {
  return async () => {
    const milestones = await scope.fetchMilestones();
    return milestones.map(({ number, title }) => ({ id: String(number), name: title }));
  };
}

function assignedOperation(scope: Scope): Required<TicketSource>["assigned"] {
  return async () => {
    const pick = scope.options.pick;
    if (pick === "assigned") return fetchOpenTickets(scope, `&assignee=${encodeURIComponent(await scope.fetchLogin())}`);
    if ("team" in pick) return fetchOpenTickets(scope, "");
    const milestones = await scope.fetchMilestones();
    const milestone = milestones.find(({ title }) => title === pick.project);
    return milestone === undefined ? [] : fetchOpenTickets(scope, `&milestone=${milestone.number}`);
  };
}

function meOperation(scope: Scope): Required<TicketSource>["me"] {
  return async () => {
    const name = await scope.fetchLogin();
    return { id: name, name };
  };
}

function searchOperation(scope: Scope): Required<TicketSource>["search"] {
  return async (text, options = {}) => {
    const words = text.trim();
    if (words === "") return [];
    if (options.alike === true && options.closed !== true) return fetchOpenTickets(scope, "");
    const exact = scope.numberFor(words) === null ? null : await scope.fetchTicket(words);
    const query = encodeURIComponent(`${words} repo:${scope.at.owner}/${scope.at.repo} is:issue${options.closed === true ? "" : " is:open"}`);
    const found = await scope.call<IssueSearchPage>("GET", `/search/issues?q=${query}&per_page=${SEARCH_PAGE}`);
    const tickets = await fetchTicketsOf(scope.at, found.items);
    return exact === null || isLeftOut(exact, options) ? tickets : [exact, ...tickets.filter((ticket) => ticket.key !== exact.key)];
  };
}

/**
 * Whether a search as `options` say leaves out the ticket `exact`: a finished one, unless closed ones are asked for.
 * @param exact the ticket the search named exactly
 * @param options the search options
 */
const isLeftOut = (exact: Ticket, options: SearchOptions): boolean => options.closed !== true && !isOpenType(exact.statusType);

/**
 * The open tickets of a milestone, one page at a time: the cursor is the next page's number.
 * @param scope the repository's shared reads and writes
 * @param project the milestone's title
 * @param after the cursor the previous page gave, or null for the first page
 */
async function fetchMilestonePage(scope: Scope, project: string, after: string | null): Promise<ScopePage> {
  const milestones = await scope.fetchMilestones();
  const milestone = milestones.find(({ title }) => title === project);
  if (milestone === undefined) return { tickets: [], next: null };
  const page = after === null ? 1 : Number(after);
  const issues = await scope.call<IssueJson[]>("GET", `${scope.base}/issues?state=open&milestone=${milestone.number}&per_page=${PAGE_SIZE}&page=${page}`);
  return { tickets: await fetchTicketsOf(scope.at, issues), next: issues.length < PAGE_SIZE ? null : String(page + 1) };
}
