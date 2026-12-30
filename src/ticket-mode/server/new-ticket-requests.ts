/**
 * The new-ticket requests: a ticket-writer run queued from a person's form or an agent's request, and the Grill, dismiss, stop and retry routes that act on those runs.
 */
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { agentName, freshId, queueAgentWriterRequest } from "../board-filing/agent-filing/writer-requests.ts";
import { loadLedger } from "../board-filing/ledger.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import { askedAgain } from "../outside-calls/failed-retry.ts";
import { log } from "../pool/pool-state.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { dismissFinishedWriters, dismissWriter, queueWriter, writerOf } from "../queue-store/queue.ts";
import type { SavedChoice } from "../read-routes.ts";
import { readChoice, writersViewOf } from "../read-routes.ts";
import { PRIORITIES } from "../run-filing/writer.ts";
import { WRITER_REQUEST_CHARS } from "../run-filing/writer-limits.ts";
import { placementOf } from "../run-filing/writer-placement.ts";
import type { Placement } from "../run-filing/writer-placement.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { sectionsNeeded } from "../ticket-source/open-decisions.ts";
import { filingRoom } from "../tracker-upkeep/filing-room.ts";
import { loadUpkeep } from "../tracker-upkeep/state.ts";
import { noteQueued } from "../tracker-upkeep/sweep.ts";
import type { Board } from "./board-types.types.ts";
import type { AgentWriterAnswer, QueuedWriterParts, WriterChoice, WriterChoiceGiven } from "./new-ticket-requests.types.ts";

const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

/** What `POST /api/writer`'s `after` may be (A11-420): leave the tickets in the backlog, the default, or queue them once the run ends cleanly. */
const AFTER_WRITING = ["backlog", "queue"] as const;

/**
 * A new-ticket request: a run of the ticket writer, which leaves drafts, and the board makes a ticket from each one when the run ends. An agent's request goes to the agent filing hold,
 * and the mode, the form and the placement are checked here; the run itself is queued by `queuedWriterRequest`, on the choice the request was stamped with.
 *
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 */
export async function newTicketRequest(board: Board, body: Json): Promise<[number, unknown]> {
  const { settings } = board;
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  const request = typeof body.request === "string" ? body.request.trim() : "";
  if (request === "" || request.length > WRITER_REQUEST_CHARS) throw new Error(`a request is 1 to ${WRITER_REQUEST_CHARS} characters`);
  if (body.agent !== undefined) return agentWriterRequest(board, body, request);
  const mode = requestMode(body, settings);
  const form = writerForm(body, settings);
  const placement = writerPlacement(body, form);
  return queuedWriterRequest({ board, body, request, mode, form, placement });
}

/**
 * The mode a new-ticket request names: "quick" when it names none, and a grill only on a machine that names a terminal, where the run's terminal opens.
 *
 * @param body the request as the route was sent it
 * @param settings the machine's ticket settings
 */
function requestMode(body: Json, settings: TicketSettings): "quick" | "grill" {
  const mode = body.mode === undefined ? "quick" : body.mode;
  if (mode !== "quick" && mode !== "grill") throw new Error("mode must be \"quick\" or \"grill\"");
  if (mode === "grill" && settings.terminal === null) throw new Error("grill needs tickets.terminal, where the run's terminal opens: name it in the host file, or choose quick");
  return mode;
}

/**
 * The new-ticket request queued as a run of the ticket writer. The model and effort are read now and stamped on the request, so a change in Settings reaches the next request, and this
 * one keeps its own, and the parent, when the form names one, is read afresh, so a ticket the tracker has none of is refused before the run is queued.
 *
 * @param parts what the request is queued with
 * @param parts.board the board the request is queued on
 * @param parts.body the request as the route was sent it
 * @param parts.request the request's text, trimmed
 * @param parts.mode the request's mode
 * @param parts.form the choices the form made
 * @param parts.placement who places the ticket
 */
async function queuedWriterRequest({ board, body, request, mode, form, placement }: QueuedWriterParts): Promise<[number, unknown]> {
  const { deps, settings, source, store, now, wake } = board;
  if (form.parent !== undefined && (await source.read(form.parent)) === null) throw new Error(`no ticket ${form.parent}`);
  const saved = readChoice(deps.choicePath);
  const queueAfter = queueAfterOf(body, saved);
  const { model, effort } = writerChoice({ settings, saved });
  const id = `w${now().toString(36)}`;
  store.set(queueWriter(store.get(), { id, request, mode, placement, form, model, effort, ...(queueAfter !== undefined && { queueAfter }) }, now()));
  wake();
  const answer: AgentWriterAnswer = { ...writersViewOf(store.get()), id };
  return [200, answer];
}

/**
 * A Grill on a ticket that holds an open decision, or a screen's behaviour to grill (A11-134), is a person's own choice (A11-257): the New ticket Grill in a terminal, with the ticket on the run.
 * The run files nothing; its answers are written into the ticket when it ends decided (`pool-board-runs.ts`). The ticket is read afresh and checked before the run is queued.
 *
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 */
export async function grillTicketRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { deps, settings, store, now, wake } = board;
  const key = String(body.key ?? "");
  const ticket = await grillTarget(board, key);
  const saved = readChoice(deps.choicePath);
  const { model, effort } = writerChoice({ settings, saved });
  store.set(queueWriter(store.get(), { id: `w${now().toString(36)}`, request: `Grill ${key}`, mode: "grill", placement: "auto", form: {}, model, effort, ticket: key,
    startedFrom: ticket.description }, now()));
  wake();
  return [200, writersViewOf(store.get())];
}

/**
 * The ticket a Grill names, as the tracker reads it now: a machine that names a writer and a terminal, a key that is a ticket's key, a ticket the tracker has, and one that holds
 * an open decision or a screen behaviour to grill. Throws naming the fault.
 *
 * @param board the board the tracker is read through
 * @param key the ticket the Grill names
 */
async function grillTarget(board: Board, key: string): Promise<Ticket> {
  const { settings, source } = board;
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  if (settings.terminal === null) throw new Error("Grill needs a terminal: name tickets.terminal in the host file");
  if (!TICKET_KEY.test(key)) throw new Error(`key must be a ticket's key, such as A11-12, not ${key}`);
  const ticket = await source.read(key);
  if (ticket === null) throw new Error(`no ticket ${key}`);
  if (sectionsNeeded(ticket).length === 0) throw new Error(`${key} has no open decision and no screen behaviour to grill`);
  return ticket;
}

/**
 * The notification centre's Clear all: the finished requests the page lists (`ids`; all of them when it names none) go in one write, and a request still under way is left as it is.
 * Ids that are present but not a list of strings are refused, never read as "none named", which would clear work the caller did not name.
 *
 * @param board the board the requests are dismissed on
 * @param body the request as the route was sent it
 */
export async function dismissFinishedRoute(board: Board, body: Json): Promise<[number, unknown]> {
  const { store, wake } = board;
  if (body.ids !== undefined && !(Array.isArray(body.ids) && body.ids.every((id) => typeof id === "string"))) throw new Error("ids must be a list of new-ticket request ids");
  store.set(dismissFinishedWriters(store.get(), body.ids as string[] | undefined));
  wake();
  return [200, writersViewOf(store.get())];
}

/**
 * A new-ticket request's stop or dismiss: the request must be this board's own, and the run is stopped or its record dismissed.
 *
 * @param board the board the request is on
 * @param run the request's id
 * @param verb the action, from the path
 */
export async function writerRunAction(board: Board, run: string, verb: string): Promise<[number, unknown]> {
  const { store, pool, wake } = board;
  if (writerOf(store.get(), run) === undefined) throw new Error(`no new-ticket request ${run}`);
  if (verb === "stop") pool.stopWriterRun(run);
  else if (verb === "dismiss") store.set(dismissWriter(store.get(), run));
  wake();
  return [200, writersViewOf(store.get())];
}

/**
 * Whether the upkeep's record in `stateDirectory` leaves an agent no room to file (HEY-293).
 * @param stateDirectory the state directory whose upkeep record is read
 */
const hasNoFilingRoom = (stateDirectory: string): boolean => filingRoom(loadUpkeep(stateDirectory)) === 0;

/**
 * A failed request asked again by a person's session (HEY-285), which the daily cap does not count since the board failed it. A tracker with no filing room still holds it (HEY-293).
 *
 * @param board the board the request is on
 * @param run the failed request's id
 * @param body the request as the route was sent it: `agent`, who asked
 */
export function writerRetryRoute(board: Board, run: string, body: Json): [number, unknown] {
  const { settings, store, now, wake } = board;
  if (hasNoFilingRoom(settings.stateDir)) return [429, { error: "held because the tracker is near or at its issue limit" }];
  const agent = agentName(body.agent);
  const id = freshId(store.get(), now());
  store.set(askedAgain(store.get(), run, { agent, as: id, now: now() }));
  wake();
  return [200, takePlaceAndAnswer(board, id)];
}

/**
 * The model and effort a new-ticket request is stamped with: the saved choice's writer parts, read now, else the host file's. A machine that names no writer is said to name none,
 * though a caller that checked before it asked has already said so.
 *
 * @param parts what the request is stamped from
 * @param parts.settings the machine's ticket settings
 * @param parts.saved the saved choice, read now
 */
function writerChoice({ settings, saved }: WriterChoiceGiven): WriterChoice {
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  return { model: saved.writerModel ?? settings.writer.model, effort: saved.writerEffort ?? settings.writer.effort };
}

/** The fields of a person's request an agent's request may not carry: an agent's is quick and auto placed, with nothing for the writer to be told to place. */
const PERSON_ONLY_FIELDS = ["repo", "project", "goal", "priority", "parent", "queueAfter"] as const;

/**
 * An agent's new-ticket request (`agent` in the body): checked against the agent filing hold, queued as a quick, auto placed request stamped with who asked, and answered as the list with the new run's `id`. A request the
 * hold stops is answered 429 with its sentence, and nothing is queued. Throws naming the field at fault.
 * @param board the board the request is queued on
 * @param body the request as the route was sent it
 * @param request the request's text, trimmed
 */
function agentWriterRequest(board: Board, body: Json, request: string): [number, unknown] {
  const { deps, settings, store, now, wake } = board;
  const agent = agentName(body.agent);
  if (body.mode !== undefined && body.mode !== "quick") throw new Error("an agent's request has mode \"quick\": a grill needs a person's terminal");
  if (body.placement !== undefined && body.placement !== "auto") throw new Error("an agent's request has placement \"auto\": placing a ticket by hand needs a person's form");
  const named = PERSON_ONLY_FIELDS.filter((field) => body[field] !== undefined);
  if (named.length > 0) throw new Error(`an agent's request names no ${named.join(", ")}: the writer places its tickets`);
  const queued = queueAgentWriterRequest({ settings, store, choice: () => readChoice(deps.choicePath), now, wake },
    { request, agent, ledger: loadLedger(settings.stateDir), trackerFull: hasNoFilingRoom(settings.stateDir) });
  return "held" in queued ? [429, { error: queued.held.text }] : [200, takePlaceAndAnswer(board, queued.id)];
}

/**
 * Take one place of the tracker's filing room for the queued agent's request `id` until the next count (HEY-293), and answer the list of `board`'s requests with it. A record that cannot be written is said in the board's
 * log, and the request stays queued.
 * @param board the board the request is queued on
 * @param id the new request's id
 */
function takePlaceAndAnswer(board: Board, id: string): unknown {
  const { settings, store } = board;
  const unrecorded = noteQueued(settings.stateDir);
  if (unrecorded !== null) log(`board filing: ${unrecorded}`);
  return { ...writersViewOf(store.get()), id };
}

/**
 * The choices a new-ticket request's form made, each one checked: a repository the machine has, a priority the drafts may name, a ticket's key. The
 * fields left out are not requirements. Throws naming the field at fault.
 *
 * @param body the request's parsed body
 * @param settings the instance's settings, whose clones name the repositories
 */
function writerForm(body: Json, settings: TicketSettings): Readonly<Record<string, string | undefined>> {
  const repository = formField(body, "repo");
  if (repository !== undefined && !Object.hasOwn(settings.clones, repository)) throw new Error(`repo must be one of ${Object.keys(settings.clones).join(", ")}, not ${repository}`);
  const priority = formField(body, "priority");
  if (priority !== undefined && !(PRIORITIES as readonly string[]).includes(priority)) throw new Error(`priority must be one of ${PRIORITIES.join(", ")}, not ${priority}`);
  const parent = formField(body, "parent");
  if (parent !== undefined && !TICKET_KEY.test(parent)) throw new Error(`parent must be a ticket's key, such as A11-12, not ${parent}`);
  return Object.fromEntries(Object.entries({ project: formField(body, "project"), repo: repository, goal: formField(body, "goal"), priority, parent }).filter(([, value]) => value !== undefined));
}

function formField(body: Json, name: string): string | undefined {
  if (body[name] === undefined || body[name] === "") return undefined;
  if (typeof body[name] !== "string") throw new TypeError(`${name} must be text`);
  return String(body[name]).trim() || undefined;
}

/**
 * Who places a new-ticket request's ticket (A11-199), from the body's `placement` and the choices `writerForm` read. A body that names no placement is read as
 * the form implies, so a caller from before placement keeps its behaviour. An `auto` request that names a choice is refused rather than dropped, so a caller
 * that thinks it placed a ticket learns it did not. Throws naming the fault.
 *
 * @param body the request's parsed body
 * @param form the choices the request's form made
 */
function writerPlacement(body: Json, form: WriterRun["form"]): Placement {
  if (body.placement === undefined) return placementOf(form);
  if (body.placement !== "auto" && body.placement !== "manual") throw new Error("placement must be \"auto\" or \"manual\"");
  if (body.placement === "auto" && placementOf(form) === "manual") {
    throw new Error("auto placement names no project, repository, goal, priority or parent: send placement manual to name them");
  }
  return body.placement;
}

/**
 * The queue defaults a request that asked "Queue them" is stamped with (A11-420): the saved choice's `model` and `effort`, read now, so a Settings change reaches the next request and
 * this one keeps its own, and planned first. Undefined for a request that keeps its tickets in the backlog. Throws naming the allowed values for any other `after`.
 *
 * @param body the request's parsed body, whose `after` says where its tickets go
 * @param saved the saved choice the queue defaults are read from
 */
function queueAfterOf(body: Json, saved: SavedChoice): QueueAfter | undefined {
  const after = body.after === undefined ? "backlog" : body.after;
  if (!(AFTER_WRITING as readonly unknown[]).includes(after)) throw new Error(`after must be ${AFTER_WRITING.map((value) => `"${value}"`).join(" or ")}, not ${JSON.stringify(after)}`);
  return after === "queue" ? { model: saved.model, effort: saved.effort, plan: true } : undefined;
}
