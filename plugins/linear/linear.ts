// @ts-check
import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import type { Keywords } from "../../src/plugins/contracts/tracker-records.types.ts";
import type { PickScope } from "../../src/ticket-mode/settings/index.types.ts";
import { callLog } from "./calls/call-log.ts";
import { once } from "./calls/call-send.ts";
import { createOnce, issue, noSuchTicket, query, setState } from "./calls/graphql-requests.ts";
import type { Client } from "./index.types.ts";
import type { LinearSourceOptions, RowCallsOptions } from "./linear.types.ts";
import { linearSetup } from "./setup.ts";
import { upkeepOf } from "./tickets/archive.ts";
import { addBlockersTo, blockersOf, pullStatesOf } from "./tickets/blockers.ts";
import { claimsOf, claimTicket, commentOn, commentsOn } from "./tickets/comments.ts";
import { me, peopleOf, projectPageOf, projectsOf, viewerName } from "./tickets/people-projects.ts";
import { attachPlanTo, detachPlanOf } from "./tickets/plan-attachments.ts";
import { linearRunFiling } from "./tickets/run-filing.ts";
import { changedSinceOf, projectSummariesOf, readTicket, stateTypesOf, textsOf, updateTicketTextOf } from "./tickets/ticket-fields.ts";
import { assignedTickets, labelledOf, scopedPage, searchOf } from "./tickets/ticket-lists.ts";
import { completeTicket, moveWorking, restoreStateOf, undoAutomaticCompletionOf } from "./tickets/ticket-states.ts";
import { trackerWritesOf } from "./tickets/tracker-writes.ts";
import type { LinearCalls } from "./tickets/tracker-writes.types.ts";
import { downloadTicket } from "./tickets/uploads.ts";
export { pullState } from "./tickets/blockers.ts";
export { latestClaimant } from "./tickets/comments.ts";
export { labelledQuery, pickQuery, scopedQuery, SEARCH_RESULTS, searchQuery } from "./tickets/ticket-lists.ts";
export type { PickQuery } from "./tickets/ticket-lists.types.ts";
export { completionOf } from "./tickets/ticket-states.ts";
export type { HistoryMove } from "./tickets/ticket-states.types.ts";
export { downloadName, uploadLinks } from "./tickets/uploads.ts";


export const LINEAR_API = "https://api.linear.app/graphql";

/**
 * Linear reads any of `closingWords` followed by a key anywhere in the body, a code span or a quoted example included, and completes the ticket on merge whatever else the body says.
 */
const KEYWORDS: Keywords = Object.freeze({
  closing: "Closes", nonClosing: "Refs",
  closingWords: Object.freeze([
    "close", "closes", "closed", "closing", "fix", "fixes", "fixed", "fixing", "resolve", "resolves", "resolved", "resolving",
    "complete", "completes", "completed", "completing", "implement", "implements", "implemented", "implementing",
  ]),
});

/**
 * The calls to Linear bound to `client`, as `tracker-writes.ts` and `archive.ts` make them.
 * @param client the Linear client the calls go through
 */
const callsOf = (client: Client): LinearCalls => ({
  query: (text, variables) => query(client, text, variables),
  issue: (identifier, fields) => issue(client, identifier, fields),
  create: (creation) => createOnce(client, creation),
  setState: (identifier, id, { stateId, state }) => setState(client, { identifier, id, stateId, state }),
  noSuchTicket,
});

/** How long a doctor row's call to Linear may take: the tracker's rows make a few, side by side, and the board's page gives a plugin's checks ten seconds in all (`CHECK_MS`, `health-read.ts`). */
const ROW_CALL_MS = 4000;

/**
 * The calls to Linear a doctor row makes with `key` over `request`: each made once, cut at `cutMs` ({@link ROW_CALL_MS} unless a repair's write says longer), and written to no call log, since doctor's own reads
 * are not the board's calls whose rate the `linear calls` row reports.
 * @param options the key, the fetch and the cut time
 * @param options.key the person's Linear key
 * @param options.request the fetch the calls go through
 * @param options.cutMs how long each call may take, ROW_CALL_MS by default
 */
export const rowCalls = ({ key, request, cutMs = ROW_CALL_MS }: RowCallsOptions): LinearCalls =>
  callsOf({ key, endpoint: LINEAR_API, request, outside: (attempt) => attempt(AbortSignal.timeout(cutMs)), log: () => undefined, calls: callLog({ stateDir: "" }) });

/**
 * The Linear source. `fetch` is the transport every call goes through: the board gives one that opens a connection for each call (`src/checkout/fresh-fetch.ts`). `outside` is the board's outside client, which times,
 * retries and counts each call; a source made without it makes each call once. `stateDir` is where the rate of failed attempts is written for doctor, and `log` is where a failed attempt is said.
 * `ticketLabel` is the label `createTicket` gives every ticket it files, left out when the block does not set it; a new-ticket run's ticket that names it on a team without it is refused. `now` is a seam for a test.
 * @param options the source's settings
 * @param options.key the person's Linear key
 * @param options.fetch the transport every call goes through
 * @param options.outside the board's outside client, or `once` for a call made once
 * @param options.pick which tickets the Pick view reads
 * @param options.stateDir where the rate of failed attempts is written
 * @param options.log where a failed attempt is said
 * @param options.now the clock
 * @param options.ticketLabel the label createTicket gives each ticket, left out when the block does not set one
 */
export function linearSource({ key, fetch: request = fetch, outside = once, pick = "assigned", stateDir: stateDirectory = "", log = () => undefined, now = Date.now, ticketLabel }: LinearSourceOptions): Required<TicketSource> {
  const client: Client = { key, endpoint: LINEAR_API, request, outside, log, calls: callLog({ stateDir: stateDirectory, now }) };
  const filing = { ticketLabel: ticketLabel ?? null, pick };
  return {
    keywords: KEYWORDS, ...trackerWritesOf(callsOf(client), filing), ...upkeepOf(callsOf(client)),
    setup: linearSetup(callsOf(client), pick),
    runFiling: linearRunFiling(callsOf(client), filing),
  ...listReads(client, pick), ...ticketReads(client), ...relatedReads(client), ...stateWrites(client), ...fileWrites(client),
  };
}

function listReads(client: Client, pick: PickScope): Required<Pick<TicketSource, "assigned" | "people" | "scoped" | "labelled" | "projects" | "projectPage" | "search">> {
  return {
    assigned: async () => assignedTickets(client, pick),
    people: () => peopleOf(client),
    scoped: (scope, after) => scopedPage(client, scope, after),
    labelled: (label) => labelledOf(client, label),
    projects: () => projectsOf(client), projectPage: (project, after) => projectPageOf(client, project, after), search: (text, options = {}) => searchOf(client, text, options),
  };
}

function ticketReads(client: Client): Required<Pick<TicketSource, "viewer" | "me" | "read" | "stateTypes" | "texts" | "changedSince" | "readComments">> {
  return {
    viewer: () => viewerName(client),
    me: () => me(client),
    read: (identifier) => readTicket(client, identifier),
    stateTypes: (keys) => stateTypesOf(client, keys),
    texts: (keys) => textsOf(client, keys),
    changedSince: (since) => changedSinceOf(client, new Date(since).toISOString(), null),
    readComments: (identifier) => commentsOn(client, identifier),
  };
}

function relatedReads(client: Client): Required<Pick<TicketSource, "pullStates" | "projectSummaries" | "claims" | "blockers">> {
  return {
    pullStates: (keys) => pullStatesOf(client, keys),
    projectSummaries: (keys) => projectSummariesOf(client, keys),
    claims: async (keys) => claimsOf(client, keys),
    blockers: async (keys) => blockersOf(client, keys),
  };
}

function stateWrites(client: Client): Required<Pick<TicketSource, "moveToWorkingState" | "restoreState" | "undoAutomaticCompletion" | "updateTicketText" | "complete" | "comment" | "claim">> {
  return {
    moveToWorkingState: async (identifier, state) => moveWorking(client, identifier, state),
    restoreState: (identifier, move) => restoreStateOf(client, identifier, move),
    undoAutomaticCompletion: (identifier, comment) => undoAutomaticCompletionOf(client, identifier, comment),
    updateTicketText: async (identifier, text) => updateTicketTextOf(client, identifier, text),
    complete: async (identifier, comment) => completeTicket(client, identifier, comment),
    comment: async (identifier, body) => commentOn(client, identifier, body),
    claim: async (identifier, claimant) => claimTicket(client, identifier, claimant),
  };
}

function fileWrites(client: Client): Required<Pick<TicketSource, "detachPlan" | "addBlockers" | "attachPlan" | "download">> {
  return {
    detachPlan: async (identifier, titles) => detachPlanOf(client, identifier, titles),
    addBlockers: async (identifier, blockerKeys) => addBlockersTo(client, identifier, blockerKeys),
    attachPlan: async (identifier, files, state) => attachPlanTo(client, { identifier, files, state }),
    download: async (ticket, directory) => downloadTicket(client, ticket, directory),
  };
}
