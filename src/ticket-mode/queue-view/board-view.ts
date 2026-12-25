// @ts-check
/**
 * It is sent to the browser with its types stripped (`server.ts`, through `stripTypeScriptTypes`), so it uses no Node API: it must run as it is in a browser.
 * The rule the page and the pool both apply is defined here once: `queue.ts` and `pool.ts` import `HANDED_BACK` and `isParked` from here rather than restating them.
 */
import { openPulls, pullsOf, type ViewEntry } from "../board-view/view-types-and-filters.ts";
import type { ViewTicket } from "../board-view/view-types-and-filters.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import type { RunEvent } from "../queue/run-log.ts";
import { followUpText, namedOwner, runnerPhrase, type CheckRecord, type ChecksFile } from "../after-merge/checks.ts";
import { personItemOf } from "../after-merge/dispatch.ts";
import { describeObserve, windowEnd } from "../after-merge/observe.ts";

/**
 * The model and effort a run uses, as its row names them: a ticket still to be planned names its planning run's too, and one worked from a
 * planning run's plan says so, since nobody agreed that plan.
 * @param entry the ticket's row on the board
 */
export function runChoiceLabel(entry: ViewEntry): string {
  const run = `${entry.model}/${entry.effort}`;
  if (entry.plan) return `plan on ${entry.plan.model}/${entry.plan.effort}, then ${run}`;
  return entry.planned ? `${run} on an unattended plan` : run;
}

/** `url` when it is an http or https address, and "" otherwise, so a link a remote board sends can never run script in this page. */
export const safeHref = (url: unknown): string => (typeof url === "string" && /^https?:\/\//i.test(url) ? url : "");

/** An instance the header's switcher offers: its connection's name, and how it is reached. */
export type ViewConnection = Readonly<{ name: string; kind: "local" | "ssh" | "https" }>;

/**
 * The connection to show: the one this browser remembers while it is still listed, this machine's otherwise, then the first, and null with none.
 * @param connections the connections the switcher offers
 * @param remembered the name this browser remembers, or null
 */
export function chosenConnection(connections: readonly ViewConnection[], remembered: string | null): ViewConnection | null {
  return connections.find((c) => c.name === remembered) ?? connections.find((c) => c.kind === "local") ?? connections[0] ?? null;
}

/**
 * Where a connection's API is: under `/c/<connection>`, which the page's service passes on to that instance.
 * @param connection the connection, or null when none is chosen
 */
export const apiBase = (connection: ViewConnection | null): string => (connection === null ? "" : `/c/${encodeURIComponent(connection.name)}`);

/**
 * Where a run's "Open terminal" goes: the page's service's worker link for `connection`, which pairs a paired browser's terminal on the way and
 * then goes to `link`. `link` is the plain address, which the link's title keeps.
 */
export const terminalOpenHref = (connection: ViewConnection, link: string): string => `${apiBase(connection)}/terminal?link=${encodeURIComponent(link)}`;

/**
 * What the switcher calls a connection.
 * @param connection the connection to name
 */
export const connectionLabel = (connection: ViewConnection): string => (connection.kind === "local" ? `${connection.name} (this machine)` : connection.name);

/** A new-ticket request's runs, as the board words each status. */
export const WRITER_STATUS_LABEL: Readonly<Record<string, string>> = Object.freeze({ queued: "Queued", writing: "Writing", waiting: "Waiting for you", done: "Done", failed: "Failed" });

/** A priority, as the New ticket form names it. */
export const WRITER_PRIORITY_LABEL: Readonly<Record<string, string>> = Object.freeze({ urgent: "Urgent", high: "High", medium: "Medium", low: "Low", none: "No priority" });

/** The pill a ticket with an open decision shows in place of its priority, and the button that starts a Grill on it. */
export const NEEDS_DECISION = "Needs a decision";
export const GRILL = "Grill";
export const GRILL_TITLE = "Grill this ticket in a terminal: the open decisions first, then a screen's behaviour. The answers are written into the ticket, which can then be queued";


/** The request form's values, as the page holds them: text, the chosen mode, and the optional choices, empty when none. */
export type WriterFormValues = Readonly<{ request: string; mode: string; placement?: string; project?: string; repo?: string; goal?: string; priority?: string; parent?: string }>;

/**
 * Whether the form can be sent, and what it says when it cannot: a request is needed, and grill needs a terminal the machine names. PURE.
 * @param form the request and the mode the person chose
 * @param options what the machine offers
 * @param options.grill whether a terminal is named for grill
 */
export function writerStart(form: Pick<WriterFormValues, "request" | "mode">, { grill }: { grill: boolean; }): Readonly<{ enabled: boolean; reason: string | null }> {
  if (form.request.trim() === "") return { enabled: false, reason: "Write what the ticket is for, in plain words" };
  if (form.mode === "grill" && !grill) return { enabled: false, reason: "Grill needs a terminal: name tickets.terminal in the host file" };
  return { enabled: true, reason: null };
}

/**
 * The request body the form sends: its text trimmed, and each choice the person made, with the empty ones left out. A form that names its placement
 * sends it: `auto` sends no choices, since the writer makes them, and `manual` sends the ones made. A form that names none sends the choices alone,
 * and the server reads the placement from them. PURE.
 * @param form the values the person entered in the form
 */
export function writerBody(form: WriterFormValues): Record<string, string> {
  const body: Record<string, string> = { request: form.request.trim(), mode: form.mode };
  if (form.placement !== undefined) body.placement = form.placement;
  if (form.placement === "auto") return body;
  for (const name of ["project", "repo", "goal", "priority", "parent"] as const) {
    const value = (form[name] ?? "").trim();
    if (value !== "") body[name] = value;
  }
  return body;
}

/**
 * The goals the New ticket form offers: the labels of the `Goal` group the listed tickets carry, once each, by name. PURE.
 * @param tickets the listed tickets
 */
export function goalNames(tickets: readonly (ViewTicket & Readonly<{ labels?: readonly Readonly<{ name: string; group: string | null }>[] }>)[]): string[] {
  return [...new Set(tickets.flatMap((t) => (t.labels ?? []).filter(({ group }) => group === "Goal").map(({ name }) => name)))].sort();
}

/**
 * The projects the New ticket form offers: those the listed tickets are in, once each, by name. PURE.
 * @param tickets the listed tickets
 */
export function projectNames(tickets: readonly ViewTicket[]): string[] {
  return [...new Set(tickets.flatMap((t) => (t.project ? [t.project] : [])))].sort();
}

/**
 * The controls a new-ticket run shows: Stop while it is under way, Dismiss once it is finished, and Open terminal while its agent is working. PURE.
 * @param run the run's phase and workspace
 */
export function writerRunActions(run: Pick<WriterRunView, "phase" | "workspace">): Readonly<{ stop: boolean; dismiss: boolean; terminal: boolean }> {
  const finished = run.phase === "finished";
  return { stop: !finished, dismiss: finished, terminal: run.workspace !== undefined && run.phase === "running" };
}

/**
 * The model and effort a new-ticket run ran on, as its card names them, or "" for a run queued before the choice was stamped on it. PURE.
 * @param run the run's model and effort
 */
export function writerChoiceLabel(run: Pick<WriterRunView, "model" | "effort">): string {
  return run.model === undefined || run.effort === undefined ? "" : `${run.model}/${run.effort}`;
}

/** A ticket a new-ticket run made, as the board shows it: its key, its address when the tracker has it, and whether Pick lists it. */
export type WriterTicketView = Readonly<{ key: string; url: string | null; inPick: boolean | null; title?: string; priority?: number; project?: string | null }>;

/** A new-ticket run's view on the board: its request, its phase, and the tickets it made. */
export type WriterRunView = Readonly<{
  id: string; request: string; mode: "quick" | "grill"; placement: "auto" | "manual"; phase: string; status: string; form: Readonly<Record<string, string>>; model?: string; effort?: string;
  workspace?: string; pane?: string; failure?: string; tickets: readonly WriterTicketView[];
}>;

/**
 * The review line of each open pull request of a run that the pool has read: `owner/repo #n: <its review state>`. A pull request the pool has not
 * read shows none.
 * @param entry the run
 * @param reviews the words each pull request's review state reads as (`pullReviewText`), by its URL
 */
export function reviewLinesOf(entry: ViewEntry, reviews: Readonly<Record<string, string>>): string[] {
  return openPulls(entry).filter(({ url }) => reviews[url] !== undefined).map(({ url }) => `${pullLabel(url)}: ${reviews[url]}`);
}

/**
 * The open pull requests the pool has read that no run lists: what the runs tab's "Pull requests" section shows for a person's pull request with
 * no run. Each is its label, its url and its review line. Empty when every one the pool has read belongs to a run, or was opened by the board for one (`runLog`).
 * A pull request the board opened for a ticket on the queue is that run's, though no entry holds it now: the log of its ticket says it opened it.
 * @param entries the board's entries
 * @param reviews the words each pull request's review state reads as, by its URL
 * @param runLog the run events by ticket, which name the pull requests the board opened (none by default)
 */
export function unlistedPulls(entries: readonly ViewEntry[], reviews: Readonly<Record<string, string>>, runLog: Readonly<Record<string, readonly RunEvent[]>> = {}): { url: string; label: string; text: string }[] {
  const opened = Object.values(runLog).flatMap((events) => events.flatMap((event) => (event.kind === "pr-opened" ? [event.url] : [])));
  const listed = new Set([...entries.flatMap((entry) => pullsOf(entry).map(({ url }) => url)), ...opened]);
  return Object.entries(reviews).filter(([url]) => !listed.has(url)).map(([url, text]) => ({ url, label: pullLabel(url), text }));
}

/**
 * A row of the board's "After-merge checks" list: a check that waits on the person, or a failed one the person closed whose follow-up is undecided, with its ticket (and the ticket's address when it has
 * one), the line, who the line names (who runs it, `runnerPhrase`, when it names no one), the runner (always the person's: the org's checks are on their ticket's Run detail), when it was listed, a failed check's pre-filled follow-up request,
 * the label of the escalation item the check is on, and whether it is overdue.
 */
export type AfterMergeCheck = Pick<CheckRecord, "id" | "key" | "url" | "line" | "runner" | "listedAt" | "state" | "result">
  & Readonly<{ owner: string; followUpText: string | null; needsYou: string | null; overdue: boolean }>;

/**
 * Whether a person closed the check, or the person's session did: a failure they closed is theirs to follow up. PURE.
 * @param check the check record
 */
const closedByPerson = (check: CheckRecord): boolean => check.closedBy === "person" || check.closedBy === "session";

/**
 * The After-merge checks the board lists for the person: every open check that waits on them for an item of the escalation list, and every failed one they (or, before A11-302, their session) closed whose follow-up is undecided, oldest first. A board or agent
 * check never shows here: the org verifies its own work, and those are on their ticket's Run detail ({@link ticketChecks}). The checks are records of their own (`after-merge/checks.ts`), so a row outlives its run and leaves only when
 * its runner closes it. PURE.
 * @param file the ticket board's checks file
 */
export function afterMergeChecks(file: ChecksFile): AfterMergeCheck[] {
  const listed = Object.values(file.checks).filter((check) => personItemOf(check) !== undefined || (check.state === "failed" && check.followUp === undefined && closedByPerson(check)));
  return listed.sort((a, b) => a.listedAt - b.listedAt).map((check) => ({
    id: check.id, key: check.key, url: check.url, line: check.line, runner: check.runner, listedAt: check.listedAt, state: check.state, ...(check.result === undefined ? {} : { result: check.result }),
    owner: namedOwner(check.owner) ?? runnerPhrase(check.runner), followUpText: check.state === "failed" ? followUpText(check) : null,
    needsYou: personItemOf(check)?.label ?? null, overdue: check.overdueAt !== undefined,
  }));
}

/**
 * One of a ticket's After-merge checks as its Run detail shows it: the line, who runs it (the board, a verifier run or a person), where it stands, the evidence or reason it closed with and who closed it, what the board
 * watches for and until when, why no run holds it, why the board handed it to an agent, and how a failure was followed up (the writer request, or null for none; absent while undecided).
 */
export type TicketCheck = Pick<CheckRecord, "id" | "line" | "runner" | "state" | "result" | "closedBy" | "closedAt" | "listedAt" | "handedOff" | "followUp" | "dueAt" | "waitingFor"> & Readonly<{ watching: string | null; windowEnds: number | null; needs?: Readonly<{ capability: string; request?: string | null; routedTo?: string }> }>;

/**
 * Every After-merge check of the ticket `key`, any runner and any state, oldest first: what its Run detail lists. PURE.
 * @param file the ticket board's checks file
 * @param key the ticket's key
 */
export function ticketChecks(file: ChecksFile, key: string): TicketCheck[] {
  return Object.values(file.checks).filter((check) => check.key === key).sort((a, b) => a.listedAt - b.listedAt).map(checkOf);
}

/**
 * One of a ticket's After-merge checks as its Run detail shows it: every field the record holds, its watch's words and when the watch window ends.
 * @param check the check record
 */
function checkOf(check: CheckRecord): TicketCheck {
  const { id, line, runner, state, result, closedBy, closedAt, listedAt, handedOff, followUp, dueAt, waitingFor, needs } = check;
  const spec = check.observe?.spec;
  const end = check.observe === undefined ? Number.POSITIVE_INFINITY : windowEnd(check.observe);
  return { id, line, runner, state, listedAt, ...(result === undefined ? {} : { result }), ...(closedBy === undefined ? {} : { closedBy }), ...(closedAt === undefined ? {} : { closedAt }),
    ...(handedOff === undefined ? {} : { handedOff }), ...(followUp === undefined ? {} : { followUp }), ...(dueAt === undefined ? {} : { dueAt }), ...(waitingFor === undefined ? {} : { waitingFor }),
    ...(needs === undefined ? {} : { needs: needsViewOf(needs) }),
    watching: spec === undefined ? null : describeObserve(spec), windowEnds: windowEndsOf(check, end) };
}

/**
 * The check's `needs` as the Run detail holds it: its capability, and the request and the runner it was routed to when the check holds them.
 * @param needs the check's needs, already known to be held
 */
function needsViewOf(needs: NonNullable<CheckRecord["needs"]>): Readonly<{ capability: string; request?: string | null; routedTo?: string }> {
  return { capability: needs.capability, ...(needs.request === undefined ? {} : { request: needs.request }), ...(needs.routedTo === undefined ? {} : { routedTo: needs.routedTo }) };
}

/**
 * When the check's watch window ends, as the Run detail shows it: the end when the watch began, else `null`.
 * @param check the check record, whose watch may have begun
 * @param end the check's window end, infinite when the check holds no watch
 */
function windowEndsOf(check: CheckRecord, end: number): number | null {
  return Number.isFinite(end) && check.observe?.began !== undefined ? end : null;
}
