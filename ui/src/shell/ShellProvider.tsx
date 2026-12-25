import { createContext, type Dispatch, type ReactNode, type SetStateAction, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { People } from "../api/types.ts";
import { chosenConnection } from "../../../src/ticket-mode/queue-view/board-view.ts";
import { ANYONE, YOU } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import { chosenProject, projectCounts } from "../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import { isQueueEmpty } from "../api/emptiness.ts";
import { createClient, type Client } from "../api/client.ts";
import type { Fetch } from "../api/request.types.ts";
import type { Answer } from "../api/answer.types.ts";
import { readCached, writeCached } from "../api/session-cache.ts";
import type { ConfigView, ConnectionsView, QueueView, TicketView, ViewConnection } from "../api/types.ts";
import { POLL_MS } from "../api/poll-schedule.ts";
import { usePoll } from "../api/use-poll.ts";
import type { PollView } from "../api/use-poll.types.ts";
import type { LifecycleView } from "../lifecycle/Lifecycle.types.ts";
import { NO_WRITERS, useWriterRuns } from "../new-ticket/use-writer-runs.ts";
import type { WriterRuns } from "../new-ticket/use-writer-runs.types.ts";
import {
  ALL_GOALS_ID, MY_TICKETS, contextParentsOf, goalEntries, goalShown, mergedTickets, ofPicked, pickedProject, pickerEntries, projectRead, runningCount, scopeOf, ticketsInScope, ticketsView, isLive, unreachableOf,
  type GoalEntry,
} from "./shell-model.ts";
import { useReachability } from "./use-reachability.ts";
import { useScopeReads, type ScopeReads } from "./use-scope-reads.ts";
import { NO_UPDATE, type UpdateView } from "../updating/update-model.ts";
import { useUpdate } from "../updating/use-update.ts";
import { browserStorage, CONNECTION_MEMORY, PROJECT_MEMORY, recalled, remembered } from "./storage.ts";

/** Everything the sidebar reads, once, so a page reuses it and never reads it again. */
export type ShellValue = Readonly<{
  /** False until the connections are known: `/api/connections` has answered, or the tab kept its last answer (A11-270). */
  connectionsReady: boolean;
  connections: readonly ViewConnection[];
  /** The reads of the instance shown: what a page calls to change something (queue a ticket, start a Grill) and to read what the shell does not. */
  client: Client;
  /** The `fetch` the client sends with: the browser's, or a test's stand-in. A read the client has no method for (the loop line's `/api/health`) sends with it too. */
  fetch: Fetch;
  /** The instance the whole UI is showing: null while the list is not read, and when it is empty (the reads then go to `/api/*` at the root). */
  connection: ViewConnection | null;
  /** Why the connections file was refused, in the service's own sentence, or null. */
  connectionsRefusal: string | null;
  switchConnection: (name: string) => void;
  retryConnections: () => void;
  /** `/api/queue`, polled every 5s: the Runs badge, the connection pill and the Runs and Run detail pages. */
  queue: LifecycleView<QueueView>;
  /** Whether the page is in the middle of an `atomaut update` (A11-217): `updating` while the queue poll fails with a reason to think so, `back` once the instance answers on the new version, else `none`. */
  update: UpdateView;
  /** The backend's sentence while the connection is an SSH remote that cannot be reached (the queue poll, which drives the pill, or the tickets read is `unreachable`), else null. A local connection's failure is never this. */
  unreachable: string | null;
  /** True once the connection has been unreachable and is reached again, until the connection is switched. */
  reconnected: boolean;
  /** "Check now": reads again at once and starts the backoff over, for the queue and for each read made once that has not answered. When the queue answers, the tickets are read again. */
  checkNow: () => void;
  /** `/api/config`, read once per connection: null until it has answered. The Tickets page reads what the instance can do from it. */
  config: ConfigView | null;
  /** `/api/tickets`, read once per connection and shown as the chosen Assignee scope: the Tickets count, the projects and the goals, and the Tickets page. */
  tickets: LifecycleView<TicketView[]>;
  /** The Assignee scope shown: the one chosen, else the setting's default. */
  scope: string;
  /** Chooses an Assignee scope, and reads its tickets when this instance reads scopes on demand and does not hold them yet. */
  chooseScope: (scope: string) => void;
  /** The scope being read now, or null. */
  readingScope: string | null;
  /** The scopes this instance has read on demand so far. */
  scopesRead: ReadonlySet<string>;
  /** Who holds the open tickets, for the Assignee counts; null until read and on an instance that lists everything at once. */
  held: People | null;
  /** Every ticket read, whatever the scope: what the Assignee counts and the label filters are made from. */
  allTickets: readonly TicketView[];
  /** The tickets and parents outside the scope that the tree nests a listed ticket under. */
  contextParents: readonly TicketView[];
  runningRuns: number | null;
  /** The chosen project's tickets, which the Tickets nav item counts; null while the tickets load. */
  ticketCount: number | null;
  /** The sidebar's Projects, each with its count: null for a project the tracker lists that has not been read yet (A11-378). */
  projects: readonly (readonly [string, number | null])[];
  project: string | null;
  chooseProject: (name: string) => void;
  goals: readonly GoalEntry[];
  goal: string;
  chooseGoal: (id: string) => void;
  /** The chosen project's tickets: the list the Tickets page (A11-196) filters by the goal. */
  projectTickets: readonly TicketView[];
  /** The new-ticket requests, polled once for every page: the Tickets page draws those under way, and the notification centre in the sidebar those finished. None on an instance that writes no tickets. */
  writers: WriterRuns;
}>;


const noop = () => undefined;
const browserFetch: Fetch = (...args) => globalThis.fetch(...args);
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

type Listing = Readonly<{ connections: readonly ViewConnection[]; refusal: string | null }>;

const NO_CONNECTIONS: Listing = { connections: [], refusal: null };

const listingOf = (view: ConnectionsView): Listing => ({ connections: view.connections, refusal: view.refusal });

/**
 * The instance the page opens on: a link's `?connection=` (A11-129), else the one this browser remembers. `chosenConnection` then falls back to this machine's.
 * @param storage the browser's storage the remembered instance is read from, or null when there is none.
 */
const nameToOpenOn = (storage: Storage | null): string | null => new URLSearchParams(globalThis.location?.search ?? "").get("connection") ?? recalled(storage, CONNECTION_MEMORY);

type Chosen = Readonly<{
  /** What a Back does to move on, for a test: the page reloads itself by default (see `useUpdate`). */
  reload?: () => void;
  listing: Listing;
  connection: ViewConnection | null;
  switchConnection: (name: string) => void;
  retryConnections: () => void;
  fetchWith: Fetch | undefined;
  children: ReactNode;
}>;

/**
 * The shell's data. It reads the connections once; the instance shown is `?connection=`, else the one remembered, else this machine's (`chosenConnection`), and a switch
 * remembers the choice and gives every read a new client for that instance, which starts them again from what the tab kept of that instance, else from `loading`. `fetchWith` and `reload` are for a test; the page uses the browser's.
 * The connection is one object per instance, since a new object would give every read a new client and start them again. A `?connection=` link is remembered too, so the next page opens on that instance.
 * @param props the shell's inputs.
 * @param props.fetchWith a test's stand-in for the browser's `fetch`, or undefined to use the browser's.
 * @param props.reload a test's stand-in for the page reload that follows an update, or undefined to reload the page.
 * @param props.children the page or pages inside the shell.
 */
export function ShellProvider({ fetchWith, reload, children }: Readonly<{ fetchWith?: Fetch; reload?: () => void; children: ReactNode }>) {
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

function connectionSwitcher(listing: Listing, setName: Dispatch<SetStateAction<string | null>>, storage: Storage | null): (name: string) => void {
  return (next) => {
    if (!listing.connections.some((candidate) => candidate.name === next)) return;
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
function ConnectionReads({ children, ...inputs }: Chosen) {
  const state = useConnectionState(inputs);
  const value: ShellValue = { ...connectionValue(inputs, state), ...readsValue(state), ...scopesValue(state), ...projectsValue(state) };
  return <ShellContext.Provider value={value}>{children}</ShellContext.Provider>;
}

function useConnectionState({ connection, fetchWith, reload }: Omit<Chosen, "children">) {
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

function useConnectionPolls({ client, connection, reload }: Readonly<{ client: Client; connection: ViewConnection | null; reload?: () => void }>) {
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

function useChoices({ client, config, ticketsRead }: Readonly<{ client: Client; config: Polls["config"]; ticketsRead: Polls["ticketsRead"] }>) {
  const storage = browserStorage();
  const [rememberedProject, setRememberedProject] = useState(() => recalled(storage, PROJECT_MEMORY));
  const [goalChoice, setGoalChoice] = useState(ALL_GOALS_ID);
  const fresh = (read: PollView<unknown>): boolean => isLive(read.state) && !read.cached;
  const projectsOn = config.data?.projects === true;
  const reads = useScopeReads(client, { listed: fresh(ticketsRead), onDemand: fresh(config) && config.data?.scopes === true, projects: fresh(config) && projectsOn });
  const [scopeChoice, setScopeChoice] = useState<string | null>(null);
  const picks = picksOf({ projectsOn, projectNames: reads.projectNames, rememberedProject, configData: config.data, scopeChoice, refusal: reads.refusal });
  useReadPicked(picks.inAProject && picks.picked !== null ? picks.picked : null, reads.readProject);
  return { storage, rememberedProject, setRememberedProject, goalChoice, setGoalChoice, setScopeChoice, projectsOn, reads, picks };
}

type Choices = ReturnType<typeof useChoices>;

function useReadPicked(target: string | null, readProject: ScopeReads["readProject"]): void {
  useEffect(() => {
    if (target !== null) readProject(target);
  }, [target, readProject]);
}

function ticketsOf({ polls, reads, scope, refusalSentence }: Readonly<{ polls: Polls; reads: ScopeReads; scope: string; refusalSentence: string | null }>) {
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

function checkNowOf({ queue, config, ticketsRead }: Polls): () => void {
  return () => {
    queue.refresh();
    for (const read of [config, ticketsRead]) {
      if (!isLive(read.state)) read.refresh();
    }
  };
}

function connectionValue({ listing, connection, switchConnection, retryConnections, fetchWith }: Omit<Chosen, "children">, { client }: ConnectionState) {
  return {
    connectionsReady: true, client, fetch: fetchWith ?? browserFetch, connections: listing.connections, connection, connectionsRefusal: listing.refusal, switchConnection, retryConnections,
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

function scopeChooser({ setScopeChoice, reads }: Choices): (next: string) => void {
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

function projectChooser({ setRememberedProject, storage, projectsOn, setScopeChoice }: Choices): (name: string) => void {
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
function picksOf({ projectsOn, projectNames, rememberedProject, configData, scopeChoice, refusal }: Readonly<{ projectsOn: boolean; projectNames: readonly string[] | null; rememberedProject: string | null; configData: ConfigView | null; scopeChoice: string | null; refusal: ScopeReads["refusal"]; }>) {
  const picked = projectsOn ? pickedProject(projectNames, rememberedProject) : null;
  const inAProject = picked !== null && picked !== MY_TICKETS;
  const scope = scopeOf(configData, scopeChoice ?? (inAProject ? ANYONE : null));
  const refused = refusal !== null && (refusal.scope === scope || (inAProject && refusal.scope === projectRead(picked)));
  return { picked, inAProject, scope, refusalSentence: refused ? refusal?.sentence ?? null : null };
}

function derivedOf({ ticketsData, ticketsReadData, extra, configData, picked, projectNames, read, rememberedProject }: Readonly<{ ticketsData: TicketView[] | null; ticketsReadData: TicketView[] | null; extra: readonly TicketView[]; configData: ConfigView | null; picked: string | null; projectNames: readonly string[] | null; read: ReadonlySet<string>; rememberedProject: string | null; }>) {
  const allTickets = mergedTickets(ticketsReadData ?? [], extra);
  const counted = projectCounts(ticketsData ?? []);
  const projects = picked === null ? counted : pickerEntries(projectNames ?? [], ticketsData ?? [], { mine: ticketsInScope(ticketsReadData ?? [], configData, YOU).length, read });
  const project = picked ?? chosenProject(counted, rememberedProject);
  const projectTickets = ofPicked(ticketsData ?? [], project);
  return { allTickets, projects, project, projectTickets, goals: goalEntries(projectTickets) };
}

type ListingSetter = Dispatch<SetStateAction<Listing | null>>;

/**
 * `/api/connections`, read once (and again on `retry`). It starts from the list the tab kept (A11-270), so a page after the first has its connection at once and its reads need not wait for
 * this one. A first read that fails leaves an empty list, as `ui.html` does: this is the only case under `pnpm ui:dev`. A read that fails after a list is held keeps that list, so the
 * sentence the person is trying to fix is not cleared by the failure.
 * THE KEPT LIST IS TAKEN UP AFTER HYDRATION, before the browser paints: the island's first render must be the page's static HTML, which was built with nothing kept, or React throws that
 * HTML away (error #418). Everything that reads a kept answer of its own sits beneath the list, so it is mounted afresh then, not hydrated.
 * The static HTML that `Shell.astro` holds back for a tab with a kept list is shown once that list is drawn, before the browser paints.
 * @param fetchWith a test's stand-in for the browser's `fetch`, or undefined to use the browser's.
 */
function useListing(fetchWith: Fetch | undefined): Readonly<{ listing: Listing | null; retry: () => void }> {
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

function useConnectionsRead(client: Client, setListing: ListingSetter): () => void {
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
  setListing((before) => (answer.ok ? listingOf(answer.data) : (before ?? NO_CONNECTIONS)));
}
