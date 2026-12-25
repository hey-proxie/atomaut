/**
 * The rules are today's (`ui.html`), so they are used here, never restated.
 */
import { defaultScope, inScope } from "../../../src/ticket-mode/ticket-picking/assignee-filter.ts";
import { inProject } from "../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import type { PollState, PollView } from "../api/use-poll.types.ts";
import type { ConfigView, QueueView, Ticket, TicketView, ViewConnection } from "../api/types.ts";
import { NO_UPDATE, type UpdateView } from "../updating/update-model.ts";

export type Pill = Readonly<{ tone: "connected" | "unreachable" | "updating"; label: string }>;

/**
 * The connection pill for the queue poll's state and the update the page is in (A11-217). Unreachable is only for an SSH connection its proxy cannot reach (the poll's `unreachable`) and always wins;
 * Updating is amber while the page shows the Updating screen; every other state is Connected, `loading`, `error` and the Back screen included, as the boards draw them (BRIEF: "Unreachable applies only
 * to SSH remote connections"). PURE.
 * @param state the queue poll's state.
 * @param update the update the page is in, `NO_UPDATE` when it is in none.
 */
export function pillOf(state: PollState, update: UpdateView = NO_UPDATE): Pill {
  if (state === "unreachable") return { tone: "unreachable", label: "Unreachable · retrying" };
  return update.kind === "updating" ? { tone: "updating", label: "Updating" } : { tone: "connected", label: "Connected" };
}

/**
 * Whether a read has answered with the instance's own data, as opposed to loading, failing, or showing the last known data of a failure. PURE.
 * @param state the read's state.
 */
export const isLive = (state: PollState): boolean => state === "ready" || state === "empty";

/**
 * The backend's sentence while the connection shown is an SSH remote that cannot be reached, else null: when any of the shell's reads is `unreachable`. The first of `views` that is
 * wins, so the queue poll, which drives the connection pill, comes first, then the reads made once. A local or https connection's failure is never this, only an error or a reconnect. PURE.
 * @param connection the connection shown, or null when there is none.
 * @param views the reads to look at, the queue poll first.
 */
export function unreachableOf(connection: Pick<ViewConnection, "kind"> | null, views: readonly Pick<PollView<unknown>, "state" | "refusal">[]): string | null {
  if (connection?.kind !== "ssh") return null;
  const down = views.find(({ state }) => state === "unreachable");
  return down === undefined ? null : (down.refusal ?? "");
}

/**
 * How many runs are running now: the Runs badge. A run is running while its `phase` is `running`. PURE.
 * @param queue the queue read, with every run in it.
 */
export const runningCount = (queue: QueueView): number => queue.entries.filter((entry) => entry.phase === "running").length;

/**
 * The Assignee scope the list shows: the one chosen, else the setting's default (`defaultScope`). An instance that names no viewer lists as it did, whatever the scope. PURE.
 * @param config the instance's config, or null until it is read.
 * @param chosen the scope the person chose, or null for the default.
 */
export const scopeOf = (config: ConfigView | null, chosen: string | null): string => chosen ?? defaultScope(config?.pickDefault ?? "you", config?.viewer ?? null);

/** The states of a read that failed. */
const FAILED: readonly PollState[] = ["error", "unreachable", "reconnecting"];

/** What the Tickets read has beyond its first answer: the scope chosen, the tickets of the scopes read on demand, the scope being read now, and why the last such read failed. */
export type ScopedReads = Readonly<{ scope: string | null; extra: readonly TicketView[]; reading: string | null; refusal: string | null }>;

/**
 * The Tickets read as the shell shows it: only the tickets in the chosen Assignee scope, which needs the config; so until the config has answered the tickets are still `loading`, and a
 * config that cannot be read is the page's failure (`ui.html` reports it the same way), with nothing shown until it can. A read that came back with tickets none of which are in scope
 * is `empty` ("Nothing is assigned to you"), except while that scope is still being read, which is `loading`. A tickets failure keeps the last good tickets, and so does a scope that could
 * not be read (`refusal`), which is an `error` in the server's own words. PURE.
 * @param tickets the tickets read.
 * @param config the config read.
 * @param reads what the Tickets read has beyond its first answer.
 * @param reads.scope the scope chosen, or null for the default.
 * @param reads.extra the tickets of the scopes read on demand.
 * @param reads.reading the scope being read now, or null.
 * @param reads.refusal why the last scope read failed, or null.
 */
export function ticketsView(tickets: PollView<TicketView[]>, config: PollView<ConfigView>, { scope = null, extra = [], reading = null, refusal = null }: Partial<ScopedReads> = {}): PollView<TicketView[]> {
  const cached = tickets.cached || config.cached;
  const first = refusedFirstRead(tickets, config);
  if (first !== null) return first;
  const shown = scopeOf(config.data, scope);
  const data = tickets.data === null ? null : ticketsInScope(mergedTickets(tickets.data, extra), config.data, shown);
  const later = refusedLaterRead({ tickets, data, shown, reading, refusal, cached });
  if (later !== null) return later;
  const state = landedState(tickets, data);
  return { state, data, refusal: tickets.refusal, cached };
}

/**
 * The read the page shows before anything else: a config that cannot be read is the page's failure with nothing shown, and a read still going on behind another is `loading`. PURE.
 * @param tickets the tickets read
 * @param config the config read
 * @returns the view to show, or null to go on
 */
function refusedFirstRead(tickets: PollView<TicketView[]>, config: PollView<ConfigView>): PollView<TicketView[]> | null {
  if (config.data === null && FAILED.includes(config.state)) return { state: config.state, data: null, refusal: config.refusal, cached: false };
  if (tickets.state === "loading" || configStillReading({ state: config.state, data: tickets.data })) return { state: "loading", data: null, refusal: null, cached: false };
  return null;
}

/**
 * The read the page shows once the scope is worked out: the scope still being read is `loading`, and a refusal the tickets read has landed is the page's error in the server's own words. PURE.
 * @param seams what the later read is judged against
 * @param seams.tickets the tickets read
 * @param seams.data the tickets in the scope, once they are worked out
 * @param seams.shown the scope shown
 * @param seams.reading the scope being read now, if any
 * @param seams.refusal the scope read's refusal, if any
 * @param seams.cached whether either read is the tab's kept copy
 * @returns the view to show, or null to go on
 */
function refusedLaterRead(seams: { tickets: PollView<TicketView[]>; data: TicketView[] | null; shown: string; reading: string | null; refusal: string | null; cached: boolean }): PollView<TicketView[]> | null {
  if (seams.data?.length === 0 && seams.reading === seams.shown) return { state: "loading", data: null, refusal: null, cached: false };
  if (seams.refusal !== null && shownState(seams.tickets.state)) return { state: "error", data: seams.data, refusal: seams.refusal, cached: seams.cached };
  return null;
}

/**
 * The state a read shows once it has landed: `empty` when no ticket is in scope, else `ready`; a state that has not landed shows as it is. PURE.
 * @param tickets the tickets read
 * @param data the tickets in the scope, once they are worked out
 * @returns the state the read shows
 */
function landedState(tickets: PollView<TicketView[]>, data: TicketView[] | null): PollState {
  return tickets.state === "ready" || tickets.state === "empty" ? (data?.length === 0 ? "empty" : "ready") : tickets.state;
}

/**
 * Whether the config's read is still going on behind tickets that have some: the page keeps loading until both
 * have arrived. PURE.
 * @param seams the config read's state (`state`) and the tickets read's data (`data`)
 * @param seams.state the config read's state
 * @param seams.data the tickets read's data, when it has any
 * @returns whether the config read is still going on
 */
function configStillReading(seams: { state: string; data: unknown }): boolean {
  return seams.state === "loading" && seams.data !== null;
}

/**
 * Whether the tickets read has landed in a state that shows: it is ready, or it came back empty. PURE.
 * @param state the tickets read's state
 * @returns whether the read has landed in a showing state
 */
function shownState(state: string): boolean {
  return state === "ready" || state === "empty";
}

/**
 * The tickets the first read gave and the pages of the scopes read since, once each by key. PURE.
 * @param first the tickets of the first read.
 * @param extra the tickets of the scopes read since.
 */
export function mergedTickets(first: readonly TicketView[], extra: readonly TicketView[]): TicketView[] {
  const seen = new Set(first.map(({ key }) => key));
  const added = extra.filter(({ key }) => {
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return [...first, ...added];
}

/**
 * The tickets in the Assignee scope, as `ui.html`'s `inView` applies it. An instance that names no viewer (an older one) lists as it did, so every ticket shows; so does a page whose
 * config could not be read. `scope` is the one chosen, else the setting's default. PURE.
 * @param tickets the tickets to filter.
 * @param config the instance's config, or null when it could not be read.
 * @param scope the Assignee scope to keep: the one chosen, else the setting's default.
 */
export function ticketsInScope(tickets: readonly TicketView[], config: ConfigView | null, scope: string = scopeOf(config, null)): TicketView[] {
  if (config === null || config.viewer === undefined) return [...tickets];
  return tickets.filter((ticket) => inScope(ticket, scope, config.viewer));
}

/**
 * The tickets the tree may nest under: a ticket outside the scope that a ticket in it hangs from is shown as context, so the child keeps its place, and so is each parent the instance
 * names (`/api/parents`). On an instance that names no viewer there is no scope to be outside of. PURE.
 * @param all every ticket read.
 * @param parents the parents the instance names for the listed tickets.
 * @param options the instance's config, or null until it is read, and the Assignee scope shown.
 * @param options.config the instance's config, or null until it is read.
 * @param options.scope the Assignee scope shown.
 */
export function contextParentsOf(all: readonly TicketView[], parents: readonly Ticket[], { config, scope }: { config: ConfigView | null; scope: string }): TicketView[] {
  const outside = config === null || config.viewer === undefined ? [] : all.filter((ticket) => !inScope(ticket, scope, config.viewer));
  return [...outside, ...parents];
}

/** What a goal entry of the sidebar stands for. The ids are opaque: a label is never mistaken for "All goals" or "(no Goal)". */
export type GoalEntry = Readonly<{ id: string; label: string; count: number }>;

export const ALL_GOALS_ID = "all";
export const NO_GOAL_ID = "none";
export const ALL_GOALS_LABEL = "All goals";
export const NO_GOAL_LABEL = "(no Goal)";
const namedGoalId = (name: string): string => `goal:${name}`;

const goalsOfTicket = (ticket: TicketView): string[] => [...new Set((ticket.labels ?? []).filter(({ group }) => group === "Goal").map(({ name }) => name))];

/**
 * The sidebar's Goals: "All goals" with the total, then each `Goal`-group label the tickets carry by how many have it (most first, then by name), and "(no Goal)" last when a
 * ticket has none. A ticket with two goals is counted under each. With no tickets the list is "All goals" at 0. PURE.
 * @param tickets the tickets in the project shown.
 */
export function goalEntries(tickets: readonly TicketView[]): GoalEntry[] {
  const counts = new Map<string, number>();
  const goalsPerTicket = tickets.map(goalsOfTicket);
  const without = goalsPerTicket.filter((goals) => goals.length === 0).length;
  for (const name of goalsPerTicket.flat()) counts.set(name, (counts.get(name) ?? 0) + 1);
  const named = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ id: namedGoalId(name), label: name, count }));
  return [{ id: ALL_GOALS_ID, label: ALL_GOALS_LABEL, count: tickets.length }, ...named, ...(without === 0 ? [] : [{ id: NO_GOAL_ID, label: NO_GOAL_LABEL, count: without }])];
}

/**
 * The goal shown: the one chosen while the entries hold it, else All goals. PURE.
 * @param entries the sidebar's goal entries.
 * @param chosen the goal id the person chose.
 */
export const goalShown = (entries: readonly GoalEntry[], chosen: string): string => (entries.some(({ id }) => id === chosen) ? chosen : ALL_GOALS_ID);

/**
 * The tickets that have the goal an entry stands for, so the Tickets list (A11-196) filters by what the sidebar shows. PURE.
 * @param tickets the tickets to filter.
 * @param goal the goal id an entry stands for.
 */
export function ticketsOfGoal(tickets: readonly TicketView[], goal: string): TicketView[] {
  if (goal === ALL_GOALS_ID) return [...tickets];
  if (goal === NO_GOAL_ID) return tickets.filter((ticket) => goalsOfTicket(ticket).length === 0);
  return tickets.filter((ticket) => goalsOfTicket(ticket).some((name) => namedGoalId(name) === goal));
}

/** The Projects entry for the signed-in person's own tickets in every project: no project can be named this, so it is never mistaken for one. */
export const MY_TICKETS = "\0my-tickets";
export const MY_TICKETS_LABEL = "My tickets, all projects";

/**
 * What a project's read is called among the reads made on demand: not a scope, which is a word or a person's id. A project is read the first time it is picked, so no choice on the page asks for every open ticket of the workspace. PURE.
 * @param name the project's name.
 */
export const projectRead = (name: string): string => `project:${name}`;

/**
 * The label a Projects entry shows. PURE.
 * @param name the project's name, or `MY_TICKETS`.
 */
export const projectLabel = (name: string): string => (name === MY_TICKETS ? MY_TICKETS_LABEL : name);

/**
 * The project shown on an instance that reads one at a time: the one remembered in this browser while the tracker lists it (or while the list is still being read), else My tickets, which is
 * where a first visit opens. PURE.
 * @param names the projects the tracker lists, or null while the list is read.
 * @param remembered the project this browser picked last, or null.
 */
export function pickedProject(names: readonly string[] | null, remembered: string | null): string {
  if (remembered === null) return MY_TICKETS;
  return names === null || names.includes(remembered) ? remembered : MY_TICKETS;
}

/**
 * The sidebar's Projects on an instance that reads one at a time: My tickets with how many of the person's own are listed, then each project the tracker lists, by name, with how many of its
 * tickets are in the scope shown once it has been read, and no count before. PURE.
 * @param names the projects the tracker lists.
 * @param shown the tickets in the scope shown.
 * @param options how many of the person's own tickets are listed, and the reads made on demand so far.
 * @param options.mine how many of the person's own tickets are listed.
 * @param options.read the reads made on demand so far.
 */
export function pickerEntries(names: readonly string[], shown: readonly TicketView[], { mine, read }: { mine: number; read: ReadonlySet<string> }): [string, number | null][] {
  return [[MY_TICKETS, mine], ...names.map((name): [string, number | null] => [name, read.has(projectRead(name)) ? shown.filter((ticket) => ticket.project === name).length : null])];
}

/**
 * The tickets of the project shown: every one for My tickets. PURE.
 * @param tickets the tickets to filter.
 * @param project the project shown, or `MY_TICKETS`.
 */
export const ofPicked = <T extends TicketView>(tickets: readonly T[], project: string | null): T[] => (project === MY_TICKETS ? [...tickets] : inProject(tickets, project));
