import type { EventSourceRow } from "../../../src/ticket-mode/change-hints/event-source.ts";
import type { Answer } from "./answer.ts";
import { mutate } from "./mutate.ts";
import { send, type Fetch, type Target } from "./request.ts";
import type {
  Change, CheckAnswer, ChoiceView, CiWeeksView, CloseRequest, ConfigView, OutcomesView, ConnectionsView, EditFile, FilingsView, FlakesView, InterventionsView, People, PickView, ProjectView, PluginActionDone, PluginActionRequest, PluginsAnswer, SecretDone, QueueChildrenView, QueueEntryView, QueueView, RunAction, RunChoice,
  SavedChoice, SettingsPreview, SettingsRestored, SettingsSaved, SettingsView, SuggestionView, Ticket, TicketsPageView, TicketView, ViewConnection, WritersView,
} from "./types.ts";
import type { PageDraw } from "../../../src/ticket-mode/page-draws.ts";
import type { PageReport } from "../../../src/ticket-mode/page-reports.ts";
import type { ReadinessAnswer } from "../../../src/ticket-mode/readiness.ts";
import type { LessonsView } from "../../../src/ticket-mode/retro/lessons-route.ts";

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
  const read = <T>(path: string, at: Target = target): Read<T> => Object.assign((signal?: AbortSignal) => send<T>(at, { method: "GET", path, signal }), { path });
  const post = <T>(path: string, body?: unknown) => mutate<T>(target, path, body);
  const keyed = (key: string) => `/api/queue/${encodeURIComponent(key)}`;
  const paged = (which: "assignee" | "project", value: string, after: string | null, signal?: AbortSignal) =>
    read<TicketsPageView>(`/api/tickets?${new URLSearchParams({ [which]: value, ...(after === null ? {} : { after }) })}`)(signal);
  const checked = (id: string) => `/api/after-merge/${id.split("#").map(encodeURIComponent).join("/")}`;
  return {
    connections: read<ConnectionsView>("/api/connections", { ...target, atRoot: true }),
    reportUpdate: (report: PageReport) => send<{ stored: true }>({ ...target, atRoot: true }, { method: "POST", path: "/api/page-reports", body: report, keepalive: true }),
    reportDraw: (draw: PageDraw) => send<{ stored: true }>({ ...target, atRoot: true }, { method: "POST", path: "/api/page-draws", body: draw, keepalive: true }),
    config: read<ConfigView>("/api/config"),
    tickets: read<TicketView[]>("/api/tickets"),
    ticketsPage: (assignee: string, after: string | null = null, signal?: AbortSignal) => paged("assignee", assignee, after, signal),
    projects: read<ProjectView[]>("/api/projects"),
    projectPage: (project: string, after: string | null = null, signal?: AbortSignal) => paged("project", project, after, signal),
    search: (text: string, signal?: AbortSignal) => read<TicketView[]>(`/api/search?${new URLSearchParams({ q: text })}`)(signal),
    people: read<People>("/api/people"),
    parents: read<Ticket[]>("/api/parents"),
    pick: read<PickView>("/api/pick"),
    queue: read<QueueView>("/api/queue"),
    queueEntry: (key: string) => read<QueueEntryView>(keyed(key)),
    writer: read<WritersView>("/api/writer"),
    interventions: read<InterventionsView>("/api/interventions"),
    flakes: read<FlakesView>("/api/flakes"),
    filings: read<FilingsView>("/api/filings"),
    ciWeeks: read<CiWeeksView>("/api/ci-weeks"),
    outcomes: (query: string) => read<OutcomesView>(`/api/outcomes${query}`),
    lessons: read<LessonsView>("/api/lessons"),
    suggestion: (keys: readonly string[], signal?: AbortSignal) => read<SuggestionView>(`/api/suggestion?${new URLSearchParams({ keys: keys.join(",") })}`)(signal),
    settings: read<SettingsView>("/api/settings"),
    health: read<Readonly<{ eventSources?: readonly EventSourceRow[] | null }>>("/api/health"),
    plugins: read<PluginsAnswer>("/api/plugins"),
    pluginsCheckedAgain: read<PluginsAnswer>("/api/plugins?check"),

    enqueue: (keys: readonly string[], choice: QueueRequest) => post<QueueView>("/api/queue", { keys, ...choice }),
    enqueueChildren: (key: string, choice: QueueRequest) => post<QueueChildrenView>("/api/queue-children", { key, ...choice }),
    publish: (keys: readonly string[]) => post<QueueView>("/api/publish", { keys }),
    pause: () => post<QueueView>("/api/paused", { paused: true }),
    resume: () => post<QueueView>("/api/paused", { paused: false }),
    setMax: (max: number) => post<QueueView>("/api/max", { max }),
    saveChoice: (change: Partial<SavedChoice>) => post<ChoiceView>("/api/choice", change),
    runAction: (key: string, action: RunAction) => post<QueueView>(`${keyed(key)}/${action}`),
    amend: (key: string, change: Partial<RunChoice>) => post<QueueView>(`${keyed(key)}/amend`, change),
    closeCheck: (id: string, close: CloseRequest) => post<CheckAnswer>(checked(id), close),
    decideFollowUp: (id: string, writer: string | null) => post<CheckAnswer>(`${checked(id)}/follow-up`, { writer }),
    editLesson: (repo: string, id: string, text: string) => post<LessonsView>("/api/lessons/edit", { repo, id, text }),
    deleteLesson: (repo: string, id: string) => post<LessonsView>("/api/lessons/delete", { repo, id }),

    writeTickets: (request: WriterRequest) => post<WritersView>("/api/writer", request),
    grillTicket: (key: string) => post<WritersView>("/api/grill-ticket", { key }),
    readiness: (keys: readonly string[]) => post<ReadinessAnswer>("/api/readiness", { keys }),
    stopWriterRun: (run: string) => post<WritersView>(`/api/writer/${encodeURIComponent(run)}/stop`),
    dismissWriterRun: (run: string) => post<WritersView>(`/api/writer/${encodeURIComponent(run)}/dismiss`),
    dismissFinishedWriterRuns: (ids: readonly string[]) => post<WritersView>("/api/writer/dismiss-finished", { ids }),

    previewSettings: (file: EditFile, changes: readonly Change[]) => post<SettingsPreview>("/api/settings/preview", { file, changes }),
    saveSettings: (save: SettingsSave) => post<SettingsSaved>("/api/settings/save", save),
    restoreSettings: (file: EditFile) => post<SettingsRestored>("/api/settings/restore", { file }),
    pluginAction: (request: PluginRequest) => post<PluginActionDone>("/api/plugins/action", request),
    pluginSecret: (request: SecretRequest) => post<SecretDone>("/api/plugins/secret", request),
  };
}

/** The client for one connection. */
export type Client = ReturnType<typeof createClient>;
