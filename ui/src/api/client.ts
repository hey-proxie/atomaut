import type { EventSourceRow } from "../../../src/ticket-mode/change-hints/event-source.ts";
import type { Answer } from "./answer.ts";
import { mutate } from "./mutate.ts";
import { send } from "./request.ts";
import type { Fetch, Target } from "./request.ts";
import type { Change, CheckAnswer, ChoiceView, CiWeeksView, CloseRequest, ConfigView, OutcomesView, ConnectionsView, EditFile, FilingsView, FlakesView, InterventionsView, People, PickView, ProjectView, PluginActionDone, PluginActionRequest, PluginsAnswer, SecretDone, QueueChildrenView, QueueEntryView, QueueView, RunAction, RunChoice, SavedChoice, SettingsPreview, SettingsRestored, SettingsSaved, SettingsView, SuggestionView, Ticket, TicketsPageView, TicketView, ViewConnection, WritersView } from "./types.ts";
import type { PageDraw } from "../../../src/ticket-mode/page-reports/page-draws.types.ts";
import type { PageReport } from "../../../src/ticket-mode/page-reports/page-reports.types.ts";
import type { LessonsView } from "../../../src/ticket-mode/retro/lessons-route.ts";
import type { ReadinessAnswer } from "../../../src/ticket-mode/readiness/readiness.types.ts";

/** What a queued run is started with: the model and effort, and whether it is planned first. */
export type QueueRequest = RunChoice & Readonly<{ plan?: boolean }>;

/** The body of a new-ticket request, as `writerBody` in `board-view.ts` builds it from the form. */
export type WriterRequest = Readonly<Record<string, string>>;

/** A secret typed on the Plugins page (A11-445): the plugin, its setting, the value, and the hash of the plugin's file as the page read it. The answer never carries the value. */
export type SecretRequest = Readonly<{ name: string; setting: string; value: string; base: string }>;

/** A Settings save: the edit, the file's hash as the page read it, and the warnings the person confirmed. */
export type SettingsSave = Readonly<{ file: EditFile; changes: readonly Change[]; base: string; confirmed?: readonly string[] }>;

/** A plugin action; `confirmed` is for an uninstall, or an install that replaces another plugin. */
export type PluginRequest = Omit<PluginActionRequest, "confirmed"> & Readonly<{ confirmed?: boolean }>;

/** A read: the signal of the poll that asked, so a connection change drops the answer. It names its path, under which the tab keeps its answer (`session-cache.ts`). */
export type Read<T> = ((signal?: AbortSignal) => Promise<Answer<T>>) & Readonly<{ path: string }>;

/**
 * One typed method per route the board calls on an instance: what `remote-proxy.ts` passes on, and `ticket:ui`'s own `/api/connections`. `connection` is the
 * one chosen on the page (null addresses `/api/...` at the root, as the dev server's proxy does). Every method resolves to an `Answer` and never throws. `reportUpdate` sends what this page showed through an update
 * to `ticket:ui` itself, always at the root, once the page is Back; its `keepalive` lets the request finish though the page reloads a few seconds after. `reportDraw` sends how long this page took to draw
 * the same way, so that a click that leaves the page does not drop it. The queue list omits each run's long text, so a run's own page reads it from `queueEntry`. A readiness check is a POST, because a ticket
 * with no score starts its scoring. Only the finished writer requests named are cleared; one still under way stays. The suggestion is advisory: the person still chooses the model and effort.
 * @param connection the instance the calls go to, or null for the root `/api/...` paths
 * @param options the optional settings of the client
 * @param options.fetch the fetch the calls use, by default the global one
 */
export function createClient(connection: ViewConnection | null, { fetch: fetchWith = (...args) => globalThis.fetch(...args) }: Readonly<{ fetch?: Fetch }> = {}) {
  const target: Target = { connection, fetch: fetchWith };
  return {
    ...rootCalls(target),
    ...readCalls(target),
    ...writeCalls(target),
  };
}

function readCalls(target: Target) {
  return {
    ...boardReads(target),
    ...queueReads(target),
    ...reviewReads(target),
    ...statusReads(target),
  };
}

function writeCalls(target: Target) {
  return {
    ...queueWrites(target),
    ...runWrites(target),
    ...writerWrites(target),
    ...settingsWrites(target),
  };
}

const keyed = (key: string) => `/api/queue/${encodeURIComponent(key)}`;
const checked = (id: string) => `/api/after-merge/${id.split("#").map(encodeURIComponent).join("/")}`;

function rootCalls(target: Target) {
  return {
    connections: readAt<ConnectionsView>({ ...target, atRoot: true }, "/api/connections"),
    reportUpdate: (report: PageReport) => send<{ stored: true }>({ ...target, atRoot: true }, { method: "POST", path: "/api/page-reports", body: report, keepalive: true }),
    reportDraw: (draw: PageDraw) => send<{ stored: true }>({ ...target, atRoot: true }, { method: "POST", path: "/api/page-draws", body: draw, keepalive: true }),
  };
}

function boardReads(target: Target) {
  const read = <T>(path: string) => readAt<T>(target, path);
  return {
    config: read<ConfigView>("/api/config"),
    tickets: read<TicketView[]>("/api/tickets"),
    ticketsPage: (assignee: string, after: string | null = null, signal?: AbortSignal) => read<TicketsPageView>(pagePath("assignee", assignee, after))(signal),
    projects: read<ProjectView[]>("/api/projects"),
    projectPage: (project: string, after: string | null = null, signal?: AbortSignal) => read<TicketsPageView>(pagePath("project", project, after))(signal),
    search: (text: string, signal?: AbortSignal) => read<TicketView[]>(`/api/search?${new URLSearchParams({ q: text })}`)(signal),
    people: read<People>("/api/people"),
  };
}

function queueReads(target: Target) {
  const read = <T>(path: string) => readAt<T>(target, path);
  return {
    parents: read<Ticket[]>("/api/parents"),
    pick: read<PickView>("/api/pick"),
    queue: read<QueueView>("/api/queue"),
    queueEntry: (key: string) => read<QueueEntryView>(keyed(key)),
    writer: read<WritersView>("/api/writer"),
    interventions: read<InterventionsView>("/api/interventions"),
    flakes: read<FlakesView>("/api/flakes"),
  };
}

function reviewReads(target: Target) {
  const read = <T>(path: string) => readAt<T>(target, path);
  return {
    filings: read<FilingsView>("/api/filings"),
    ciWeeks: read<CiWeeksView>("/api/ci-weeks"),
    outcomes: (query: string) => read<OutcomesView>(`/api/outcomes${query}`),
    lessons: read<LessonsView>("/api/lessons"),
    suggestion: (keys: readonly string[], signal?: AbortSignal) => read<SuggestionView>(`/api/suggestion?${new URLSearchParams({ keys: keys.join(",") })}`)(signal),
    settings: read<SettingsView>("/api/settings"),
  };
}

function statusReads(target: Target) {
  const read = <T>(path: string) => readAt<T>(target, path);
  return {
    health: read<Readonly<{ eventSources?: readonly EventSourceRow[] | null }>>("/api/health"),
    plugins: read<PluginsAnswer>("/api/plugins"),
    pluginsCheckedAgain: read<PluginsAnswer>("/api/plugins?check"),
  };
}

function queueWrites(target: Target) {
  const post = <T>(path: string, body?: unknown) => mutate<T>(target, path, body);
  return {
    enqueue: (keys: readonly string[], choice: QueueRequest) => post<QueueView>("/api/queue", { keys, ...choice }),
    enqueueChildren: (key: string, choice: QueueRequest) => post<QueueChildrenView>("/api/queue-children", { key, ...choice }),
    publish: (keys: readonly string[]) => post<QueueView>("/api/publish", { keys }),
    pause: () => post<QueueView>("/api/paused", { paused: true }),
    resume: () => post<QueueView>("/api/paused", { paused: false }),
    setMax: (max: number) => post<QueueView>("/api/max", { max }),
    saveChoice: (change: Partial<SavedChoice>) => post<ChoiceView>("/api/choice", change),
  };
}

function runWrites(target: Target) {
  const post = <T>(path: string, body?: unknown) => mutate<T>(target, path, body);
  return {
    runAction: (key: string, action: RunAction) => post<QueueView>(`${keyed(key)}/${action}`),
    amend: (key: string, change: Partial<RunChoice>) => post<QueueView>(`${keyed(key)}/amend`, change),
    closeCheck: (id: string, close: CloseRequest) => post<CheckAnswer>(checked(id), close),
    decideFollowUp: (id: string, writer: string | null) => post<CheckAnswer>(`${checked(id)}/follow-up`, { writer }),
    editLesson: (repo: string, id: string, text: string) => post<LessonsView>("/api/lessons/edit", { repo, id, text }),
    deleteLesson: (repo: string, id: string) => post<LessonsView>("/api/lessons/delete", { repo, id }),
  };
}

function writerWrites(target: Target) {
  const post = <T>(path: string, body?: unknown) => mutate<T>(target, path, body);
  return {
    writeTickets: (request: WriterRequest) => post<WritersView>("/api/writer", request),
    grillTicket: (key: string) => post<WritersView>("/api/grill-ticket", { key }),
    readiness: (keys: readonly string[]) => post<ReadinessAnswer>("/api/readiness", { keys }),
    stopWriterRun: (run: string) => post<WritersView>(`/api/writer/${encodeURIComponent(run)}/stop`),
    dismissWriterRun: (run: string) => post<WritersView>(`/api/writer/${encodeURIComponent(run)}/dismiss`),
    dismissFinishedWriterRuns: (ids: readonly string[]) => post<WritersView>("/api/writer/dismiss-finished", { ids }),
  };
}

function settingsWrites(target: Target) {
  const post = <T>(path: string, body?: unknown) => mutate<T>(target, path, body);
  return {
    previewSettings: (file: EditFile, changes: readonly Change[]) => post<SettingsPreview>("/api/settings/preview", { file, changes }),
    saveSettings: (save: SettingsSave) => post<SettingsSaved>("/api/settings/save", save),
    restoreSettings: (file: EditFile) => post<SettingsRestored>("/api/settings/restore", { file }),
    pluginAction: (request: PluginRequest) => post<PluginActionDone>("/api/plugins/action", request),
    pluginSecret: (request: SecretRequest) => post<SecretDone>("/api/plugins/secret", request),
  };
}

function readAt<T>(at: Target, path: string): Read<T> {
  return Object.assign((signal?: AbortSignal) => send<T>(at, { method: "GET", path, signal }), { path });
}

function pagePath(which: "assignee" | "project", value: string, after: string | null): string {
  return `/api/tickets?${new URLSearchParams({ [which]: value, ...(after === null ? {} : { after }) })}`;
}

/** The client for one connection. */
export type Client = ReturnType<typeof createClient>;
