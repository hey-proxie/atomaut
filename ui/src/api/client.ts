import { withoutNulls } from "../../../src/lib/received.ts";
import { followUpRead } from "../../../src/ticket-mode/after-merge/follow-up.ts";
import type { PageDraw } from "../../../src/ticket-mode/page-reports/page-draws.types.ts";
import type { PageReport } from "../../../src/ticket-mode/page-reports/page-reports.types.ts";
import type { ReadinessAnswer } from "../../../src/ticket-mode/readiness/readiness.types.ts";
import type { LessonsView } from "../../../src/ticket-mode/retro/lessons-route.types.ts";
import type { QueueEntryView as ServedEntryView } from "../../../src/ticket-mode/server.ts";
import type { ClientOptions, HealthView, PluginRequest, QueueRequest, Read, Receive, Refused, SecretRequest, SettingsSave, StoredAck, WriterRequest } from "./client.types.ts";
import { mutate } from "./mutate.ts";
import { sendRequest } from "./request.ts";
import type { Target } from "./request.types.ts";
import type { Change, CheckAnswer, ChoiceView, CiWeeksView, CloseRequest, ConfigView, ConnectionsView, EditFile, FilingsView, FlakesView, InterventionsView, OutcomesView, ParkRequest, People, PickView, PluginActionDone, PluginsAnswer, ProjectView, QueueChildrenView, QueueEntryView, QueueView, RetroAnswer,RunAction, RunChoice, SavedChoice, SecretDone, SettingsPreview, SettingsRestored, SettingsSaved, SettingsView, SuggestionView, Ticket, TicketsPageView, TicketView, ViewConnection, WritersView } from "./types.ts";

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
export function createClient(connection: ViewConnection | null, { fetch: fetchWith = (...arguments_) => globalThis.fetch(...arguments_) }: ClientOptions = {}) {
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
    reportUpdate: (report: PageReport) => sendRequest<StoredAck>({ ...target, atRoot: true }, { method: "POST", path: "/api/page-reports", body: report, keepalive: true }),
    reportDraw: (draw: PageDraw) => sendRequest<StoredAck>({ ...target, atRoot: true }, { method: "POST", path: "/api/page-draws", body: draw, keepalive: true }),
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
    queueEntry: (key: string) => receivedAs(read<ServedEntryView>(keyed(key)), entryViewReceived),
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
    retro: (query: string) => read<RetroAnswer>(`/api/retro${query}`),
    lessons: read<LessonsView>("/api/lessons"),
    suggestion: (keys: readonly string[], signal?: AbortSignal) => read<SuggestionView>(`/api/suggestion?${new URLSearchParams({ keys: keys.join(",") })}`)(signal),
    settings: read<SettingsView>("/api/settings"),
  };
}

function statusReads(target: Target) {
  const read = <T>(path: string) => readAt<T>(target, path);
  return {
    health: receivedAs(read<HealthView>("/api/health"), (health) => withoutNulls(health, ["eventSources"])),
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
    closeCheck: (id: string, close: CloseRequest | ParkRequest) => post<CheckAnswer>(checked(id), close),
    decideFollowUp: (id: string, writer: string | null) => post<CheckAnswer>(`${checked(id)}/follow-up`, { writer }),
    editLesson: (repository: string, id: string, text: string) => post<LessonsView>("/api/lessons/edit", { repo: repository, id, text }),
    deleteLesson: (repository: string, id: string) => post<LessonsView>("/api/lessons/delete", { repo: repository, id }),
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
  return Object.assign((signal?: AbortSignal) => sendRequest<T>(at, { method: "GET", path, signal }), { path });
}

/** `read` with each good answer's data turned by `receive` into how the page holds it, whichever version of an instance wrote it. */
function receivedAs<From, To>(read: Read<From>, receive: Receive<From, To>): Read<To> {
  const received = async (signal?: AbortSignal) => {
    const answer = await read(signal);
    return answer.ok ? { ...answer, data: receive(answer.data) } : refusalReceived(answer, receive);
  };
  return Object.assign(received, { path: read.path });
}

/** A `refusal` with `lastKnown`, the data it last knew, when it carries it, turned by `receive` as a good answer's is. */
function refusalReceived<From, To>({ lastKnown, ...refusal }: Refused<From>, receive: Receive<From, To>): Refused<To> {
  return lastKnown === undefined ? refusal : { ...refusal, lastKnown: { ...lastKnown, data: receive(lastKnown.data) } };
}

/** A run's page: its `view`, and each of its `afterMergeChecks` with a follow-up written as null held as none. PURE. */
const entryViewReceived = ({ afterMergeChecks, ...view }: ServedEntryView): QueueEntryView =>
  (afterMergeChecks === undefined ? view : { ...view, afterMergeChecks: afterMergeChecks.map(followUpRead) });

function pagePath(which: "assignee" | "project", value: string, after: string | null): string {
  return `/api/tickets?${new URLSearchParams({ [which]: value, ...(after !== null && { after }) })}`;
}

/** The client for one connection. */
export type Client = ReturnType<typeof createClient>;
