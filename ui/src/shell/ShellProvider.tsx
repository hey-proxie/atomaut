import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { chosenProject, projectCounts } from "../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import { chosenConnection } from "../../../src/ticket-mode/queue-view/board-view.ts";
import { ANYONE, YOU } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import type { Answer } from "../api/answer.types.ts";
import { type Client, createClient } from "../api/client.ts";
import { isQueueEmpty } from "../api/emptiness.ts";
import { POLL_MS } from "../api/poll-schedule.ts";
import type { Fetch } from "../api/request.types.ts";
import { readCached, writeCached } from "../api/session-cache.ts";
import type { ConnectionsView } from "../api/types.ts";
import type { ConfigView, QueueView, TicketView } from "../api/types.ts";
import { usePoll } from "../api/use-poll.ts";
import type { PollView } from "../api/use-poll.types.ts";
import { NO_WRITERS, useWriterRuns } from "../new-ticket/use-writer-runs.ts";
import { NO_UPDATE } from "../updating/update-model.ts";
import { useUpdate } from "../updating/use-update.ts";
import {
  ALL_GOALS_ID, contextParentsOf, goalEntries, goalShown, isLive, mergedTickets, MY_TICKETS, ofPicked, pickedProject, pickerEntries, projectRead, runningCount, scopeOf,
  ticketsInScope, ticketsView, unreachableOf,
} from "./shell-model.ts";
import type { CheckNow, ChoicesInputs, ChooseProject, ChooseScope, ConnectionPollsInputs, ConnectionReadsProps, ConnectionSwitcher, DerivedInputs, Listing, ListingRead, ListingSetter, PicksInputs, RetryRead, SetConnectionName, ShellProviderProps, ShellValue, TicketsOfInputs } from "./ShellProvider.types.ts";
import { browserStorage, CONNECTION_MEMORY, PROJECT_MEMORY, recalled, remembered } from "./storage.ts";
import { useReachability } from "./use-reachability.ts";
import { useScopeReads } from "./use-scope-reads.ts";
import type { ScopeReads } from "./use-scope-reads.types.ts";



const noop = () => undefined;
const browserFetch: Fetch = (...arguments_) => globalThis.fetch(...arguments_);
const isFresh = (read: PollView<unknown>): boolean => isLive(read.state) && !read.cached;
const LOADING_VIEW = { state: "loading", data: null, refusal: null, cached: false, refresh: noop } as const;

/** The shell as it is before anything is read: nothing chosen, everything loading. */
const LOADING_SHELL: ShellValue = {
  connectionsReady: false, client: createClient(null), fetch: browserFetch, connections: [], connection: null, connectionsRefusal: null, switchConnection: noop, retryConnections: noop,
  queue: LOADING_VIEW, update: NO_UPDATE, unreachable: null, reconnected: false, checkNow: noop, config: null, tickets: LOADING_VIEW, scope: scopeOf(null, null), chooseScope: noop, readingScope: null, scopesRead: new Set(), held: null, allTickets: [], contextParents: [],
  runningRuns: null, ticketCount: null, projects: [], project: null, chooseProject: noop, goals: [], goal: ALL_GOALS_ID, chooseGoal: noop, projectTickets: [], writers: NO_WRITERS,
};

const ShellContext = createContext<ShellValue>(LOADING_SHELL);

/** The shell's reads, for the sidebar and the page inside it. */
export const useShell = (): ShellValue => useContext(ShellContext);


const NO_CONNECTIONS: Listing = { connections: [], refusal: null };

const listingOf = (view: ConnectionsView): Listing => ({ connections: view.connections, refusal: view.refusal });

/**
 * The instance the page opens on: a link's `?connection=` (A11-129), else the one this browser remembers. `chosenConnection` then falls back to this machine's.
 * @param storage the browser's storage the remembered instance is read from, or null when there is none.
 */
const nameToOpenOn = (storage: Storage | null): string | null => new URLSearchParams(globalThis.location?.search ?? "").get("connection") ?? recalled(storage, CONNECTION_MEMORY);


/**
 * The shell's data. It reads the connections once; the instance shown is `?connection=`, else the one remembered, else this machine's (`chosenConnection`), and a switch
 * remembers the choice and gives every read a new client for that instance, which starts them again from what the tab kept of that instance, else from `loading`. `fetchWith` and `reload` are for a test; the page uses the browser's.
 * The connection is one object per instance, since a new object would give every read a new client and start them again. A `?connection=` link is remembered too, so the next page opens on that instance.
 * @param props the shell's inputs.
 * @param props.fetchWith a test's stand-in for the browser's `fetch`, or undefined to use the browser's.
 * @param props.reload a test's stand-in for the page reload that follows an update, or undefined to reload the page.
 * @param props.children the page or pages inside the shell.
 */
export function ShellProvider({ fetchWith, reload, children }: ShellProviderProps) {
  const { listing, retry } = useListing(fetchWith);
  const { connection, setName, storage } = useChosenConnection(listing);
  useRememberLinked(listing, storage);
  if (listing === null) return <ShellContext.Provider value={LOADING_SHELL}>{children}</ShellContext.Provider>;
  const switchConnection = connectionSwitcher(listing, setName, storage);
  return (
    <ConnectionReads key={connection?.name ?? ""} listing={listing} connection={connection} switchConnection={switchConnection} retryConnections={retry} fetchWith={fetchWith} {...(reload === undefined ? {} : { reload })}>
      {children}
    </ConnectionReads>
  );
}

function useChosenConnection(listing: Listing | null) {
  const storage = browserStorage();
  const [name, setName] = useState<string | null>(() => nameToOpenOn(storage));
  const chosen = listing === null ? null : chosenConnection(listing.connections, name);
  const connection = useMemo(() => chosen, [chosen?.kind, chosen?.name]);
  return { connection, setName, storage };
}

function useRememberLinked(listing: Listing | null, storage: Storage | null): void {
  useEffect(() => {
    const linked = new URLSearchParams(globalThis.location?.search ?? "").get("connection");
    if (listing !== null && linked !== null && listing.connections.some((candidate) => candidate.name === linked)) remembered(storage, CONNECTION_MEMORY, linked);
  }, [listing, storage]);
}

function connectionSwitcher(listing: Listing, setName: SetConnectionName, storage: Storage | null): ConnectionSwitcher {
  return (next) => {
    if (listing.connections.every((candidate) => candidate.name !== next)) return;
    setName(next);
    remembered(storage, CONNECTION_MEMORY, next);
  };
}

/**
 * The reads of one connection. It is keyed by the connection, so a switch drops every read and every choice made on the other instance. While the Updating screen shows, the queue is polled every POLL_MS rather than on the backoff of up to 60 s, so the page returns within one poll of the instance.
 * The Updating screen starts from what the instance itself answers here, not from a queue the tab kept. The new-ticket requests are polled for as long as the shell is, so the bell on every page has them. Reads beside the tickets wait for a live answer, since the last data of an unreachable connection is no reason to ask for more; the kept tickets and config are not asked for, as the instance works the parents out from the tickets it listed.
 * @param props the connection's inputs and the shell's actions.
 * @param props.listing the connections file as it was last read.
 * @param props.connection the instance these reads go to, or null when there is none.
 * @param props.switchConnection chooses another connection by name.
 * @param props.retryConnections reads the connections file again.
 * @param props.fetchWith a test's stand-in for the browser's `fetch`, or undefined to use the browser's.
 * @param props.reload a test's stand-in for the page reload, or undefined to reload the page.
 * @param props.children the page or pages inside the shell.
 */
function ConnectionReads({ children, ...inputs }: ConnectionReadsProps) {
  const state = useConnectionState(inputs);
  const value: ShellValue = { ...connectionValue(inputs, state), ...readsValue(state), ...scopesValue(state), ...projectsValue(state) };
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

function useConnectionState({ connection, fetchWith, reload }: Omit<ConnectionReadsProps, "children">) {
  const client = useMemo(() => createClient(connection, fetchWith === undefined ? {} : { fetch: fetchWith }), [connection, fetchWith]);
  const polls = useConnectionPolls({ client, connection, reload });
  const choices = useChoices({ client, config: polls.config, ticketsRead: polls.ticketsRead });
  const tickets = ticketsOf({ polls, reads: choices.reads, scope: choices.picks.scope, refusalSentence: choices.picks.refusalSentence });
  const derived = derivedOf({ ticketsData: tickets.data, ticketsReadData: polls.ticketsRead.data, extra: choices.reads.extra, configData: polls.config.data, picked: choices.picks.picked, projectNames: choices.reads.projectNames, read: choices.reads.read, rememberedProject: choices.rememberedProject });
  const unreachable = unreachableOf(connection, [polls.queue, polls.ticketsRead, polls.config]);
  const { reconnected } = useReachability(unreachable, tickets.refresh);
  const checkNow = checkNowOf(polls);
  const writers = useWriterRuns({ client, connection, tickets, enabled: polls.config.data?.writer === true });
  return { client, polls, choices, tickets, derived, unreachable, reconnected, checkNow, writers };
}

type ConnectionState = ReturnType<typeof useConnectionState>;

function useConnectionPolls({ client, connection, reload }: ConnectionPollsInputs) {
  const config = usePoll<ConfigView>(client.config, { connection, repeat: false, isEmpty: () => false });
  const updating = useRef(false);
  const queue = usePoll<QueueView>(client.queue, { connection, isEmpty: isQueueEmpty, maxWaitMs: () => (updating.current ? POLL_MS : Infinity) });
  const update = useUpdate(queue.cached ? { state: queue.state, data: null } : queue, reload);
  useEffect(() => {
    updating.current = update.kind === "updating";
  }, [update.kind]);
  const ticketsRead = usePoll<TicketView[]>(client.tickets, { connection, repeat: false });
  return { config, queue, update, ticketsRead };
}

type Polls = ReturnType<typeof useConnectionPolls>;

function useChoices({ client, config, ticketsRead }: ChoicesInputs) {
  const storage = browserStorage();
  const [rememberedProject, setRememberedProject] = useState(() => recalled(storage, PROJECT_MEMORY));
  const [goalChoice, setGoalChoice] = useState(ALL_GOALS_ID);
  const isProjectsOn = config.data?.projects === true;
  const reads = useScopeReads(client, { listed: isFresh(ticketsRead), onDemand: isFresh(config) && config.data?.scopes === true, projects: isFresh(config) && isProjectsOn });
  const [scopeChoice, setScopeChoice] = useState<string | null>(null);
  const picks = picksOf({ projectsOn: isProjectsOn, projectNames: reads.projectNames, rememberedProject, configData: config.data, scopeChoice, refusal: reads.refusal });
  useReadPicked(picks.inAProject && picks.picked !== null ? picks.picked : null, reads.readProject);
  return { storage, rememberedProject, setRememberedProject, goalChoice, setGoalChoice, setScopeChoice, projectsOn: isProjectsOn, reads, picks };
}

type Choices = ReturnType<typeof useChoices>;

function useReadPicked(target: string | null, readProject: ScopeReads["readProject"]): void {
  useEffect(() => {
    if (target !== null) readProject(target);
  }, [target, readProject]);
}

function ticketsOf({ polls, reads, scope, refusalSentence }: TicketsOfInputs) {
  const { ticketsRead, config } = polls;
  return {
    ...ticketsView(ticketsRead, config, { scope, extra: reads.extra, reading: reads.reading, refusal: refusalSentence }),
    refresh: () => {
      ticketsRead.refresh();
      config.refresh();
      reads.readScope(scope);
    },
  };
}

function checkNowOf({ queue, config, ticketsRead }: Polls): CheckNow {
  return () => {
    queue.refresh();
    for (const read of [config, ticketsRead]) {
      if (!isLive(read.state)) read.refresh();
    }
  };
}

function connectionValue({ listing, connection, switchConnection, retryConnections, fetchWith = browserFetch }: Omit<ConnectionReadsProps, "children">, { client }: ConnectionState) {
  return {
    connectionsReady: true, client, fetch: fetchWith, connections: listing.connections, connection, connectionsRefusal: listing.refusal, switchConnection, retryConnections,
  };
}

function readsValue({ polls, tickets, unreachable, reconnected, checkNow, writers }: ConnectionState) {
  return { queue: polls.queue, update: polls.update, unreachable, reconnected, checkNow, config: polls.config.data, tickets, writers };
}

function scopesValue({ choices, polls, tickets, derived }: ConnectionState) {
  const { reads, picks: { scope } } = choices;
  return {
    scope, held: reads.held, allTickets: derived.allTickets, readingScope: reads.reading, scopesRead: reads.read,
    chooseScope: scopeChooser(choices),
    contextParents: contextParentsOf(derived.allTickets, reads.parents, { config: polls.config.data, scope }),
    runningRuns: polls.queue.data === null ? null : runningCount(polls.queue.data),
    ticketCount: tickets.data === null ? null : derived.projectTickets.length,
  };
}

function scopeChooser({ setScopeChoice, reads }: Choices): ChooseScope {
  return (next) => {
    setScopeChoice(next);
    reads.readScope(next);
  };
}

function projectsValue({ choices, derived }: ConnectionState) {
  return {
    projects: derived.projects, project: derived.project, chooseProject: projectChooser(choices),
    goals: derived.goals, goal: goalShown(derived.goals, choices.goalChoice), chooseGoal: choices.setGoalChoice, projectTickets: derived.projectTickets,
  };
}

function projectChooser({ setRememberedProject, storage, projectsOn, setScopeChoice }: Choices): ChooseProject {
  return (name) => {
    setRememberedProject(name);
    remembered(storage, PROJECT_MEMORY, name);
    if (projectsOn) setScopeChoice(null);
  };
}

/**
 * Which project and Assignee scope the page shows, and the sentence of a refused scope read that belongs to it. A project's list starts on Anyone so that it holds the project's tickets whoever has them.
 * @param picks the inputs the choice is made from.
 * @param picks.projectsOn whether the instance reads a project at a time.
 * @param picks.projectNames the projects the tracker lists, or null until read.
 * @param picks.rememberedProject the project this browser picked last, or null.
 * @param picks.configData the instance's config, or null until read.
 * @param picks.scopeChoice the Assignee scope the person chose, or null for the default.
 * @param picks.refusal the last refused scope read, or null.
 */
function picksOf({ projectsOn, projectNames, rememberedProject, configData, scopeChoice, refusal }: PicksInputs) {
  const picked = projectsOn ? pickedProject(projectNames, rememberedProject) : null;
  const isInAProject = picked !== null && picked !== MY_TICKETS;
  const scope = scopeOf(configData, scopeChoice ?? (isInAProject ? ANYONE : null));
  const isRefused = refusal !== null && (refusal.scope === scope || (isInAProject && refusal.scope === projectRead(picked)));
  return { picked, inAProject: isInAProject, scope, refusalSentence: isRefused ? refusal?.sentence ?? null : null };
}

function derivedOf({ ticketsData, ticketsReadData, extra, configData, picked, projectNames, read, rememberedProject }: DerivedInputs) {
  const listed = ticketsData === null ? [] : ticketsData;
  const readTickets = ticketsReadData === null ? [] : ticketsReadData;
  const names = projectNames === null ? [] : projectNames;
  const allTickets = mergedTickets(readTickets, extra);
  const counted = projectCounts(listed);
  const projects = picked === null ? counted : pickerEntries(names, listed, { mine: ticketsInScope(readTickets, configData, YOU).length, read });
  const project = picked ?? chosenProject(counted, rememberedProject);
  const projectTickets = ofPicked(listed, project);
  return { allTickets, projects, project, projectTickets, goals: goalEntries(projectTickets) };
}

/**
 * `/api/connections`, read once (and again on `retry`). It starts from the list the tab kept (A11-270), so a page after the first has its connection at once and its reads need not wait for
 * this one. A first read that fails leaves an empty list, as `ui.html` does: this is the only case under `pnpm ui:dev`. A read that fails after a list is held keeps that list, so the
 * sentence the person is trying to fix is not cleared by the failure.
 * THE KEPT LIST IS TAKEN UP AFTER HYDRATION, before the browser paints: the island's first render must be the page's static HTML, which was built with nothing kept, or React throws that
 * HTML away (error #418). Everything that reads a kept answer of its own sits beneath the list, so it is mounted afresh then, not hydrated.
 * The static HTML that `Shell.astro` holds back for a tab with a kept list is shown once that list is drawn, before the browser paints.
 * @param fetchWith a test's stand-in for the browser's `fetch`, or undefined to use the browser's.
 */
function useListing(fetchWith: Fetch | undefined): ListingRead {
  const client = useMemo(() => createClient(null, fetchWith === undefined ? {} : { fetch: fetchWith }), [fetchWith]);
  const [listing, setListing] = useState<Listing | null>(null);
  useKeptListing(client, setListing);
  useDropKeptMark(listing);
  const retry = useConnectionsRead(client, setListing);
  return { listing, retry };
}

function useKeptListing(client: Client, setListing: ListingSetter): void {
  useLayoutEffect(() => {
    const kept = readCached<ConnectionsView>(null, client.connections.path);
    if (kept !== null) setListing((before) => before ?? listingOf(kept.data));
  }, [client]);
}

function useDropKeptMark(listing: Listing | null): void {
  useLayoutEffect(() => {
    if (listing !== null) delete document.documentElement.dataset.kept;
  }, [listing]);
}

function useConnectionsRead(client: Client, setListing: ListingSetter): RetryRead {
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const reading = new AbortController();
    void client.connections(reading.signal).then((answer) => {
      if (!reading.signal.aborted) receiveListing(client, answer, setListing);
    });
    return () => reading.abort();
  }, [client, attempt]);
  return () => setAttempt((count) => count + 1);
}

function receiveListing(client: Client, answer: Answer<ConnectionsView>, setListing: ListingSetter): void {
  if (answer.ok) writeCached(null, client.connections.path, answer.data);
  setListing((before) => (answer.ok ? listingOf(answer.data) : (before === null ? NO_CONNECTIONS : before)));
}
