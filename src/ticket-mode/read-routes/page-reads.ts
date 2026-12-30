// @ts-check
/**
 * The page's own reads: its config, its settings, what an empty Pick list says, and the people who hold tickets.
 */
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { hasFeatures } from "../../plugins/has-features.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import { hostFilePath } from "../jobserver/ticket-state-directory.ts";
import type { PickView, ReadBoard, ReadSeams } from "../read-routes.types.ts";
import { publisherStateOf, reviewerStateOf } from "../reviewer-port/concern-states.ts";
import { PRIORITIES } from "../run-filing/writer.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import { EFFORTS, maxSourceAt, MODELS, readSettingsView } from "../settings-view/settings-read.ts";
import { pickEmptyText, pickLabel } from "../ticket-picking/pick-scope.ts";
import { readChoice } from "./saved-choice.ts";

/** Whether a board plans a ticket first: `settings` names a planner and a plan, and `source` can take the plan it writes. */
export const doesPlan = (settings: Pick<TicketSettings, "planner" | "plan">, source: Pick<TicketSource, "attachPlan">): boolean =>
  settings.planner !== null && settings.plan !== null && source.attachPlan !== undefined;

/** What `/api/config` answers: the board's choices and capabilities. The UI's client names this type, so a field renamed here fails its `tsc`. */
export type ConfigView = Awaited<ReturnType<typeof configView>>;

/**
 * The page's own reads: its config, settings and plugins, the empty Pick list and the people who hold tickets. The Plugins section is its own call (A11-163): a plugin's checks run programs, and the rest of the page must not wait on them or fail with them; `?check` asks for fresh checks (A11-270).
 *
 * @param seams the board and the request
 * @returns the answer, or `undefined` for a request no route here names
 */
export async function pageReads(seams: ReadSeams): Promise<[number, unknown] | undefined> {
  const { board, method, path, query } = seams;
  if (method === "GET" && path === "/api/config") return [200, await configView(board)];
  if (method === "GET" && path === "/api/settings") return [200, await settingsRead(board)];
  if (method === "GET" && path === "/api/plugins") return [200, await board.plugins.read({ check: query.has("check") })];
  if (method === "GET" && path === "/api/pick") return pickRead(board);
  if (method === "GET" && path === "/api/people") return peopleRead(board);
  return undefined;
}

/**
 * The read-only Settings page: each file read fresh, so a refusal names its field, and the instance's own queue and choice (A11-131).
 *
 * @param board the board being read
 * @returns the Settings view
 */
async function settingsRead(board: ReadBoard): Promise<unknown> {
  const { settings, store, paths } = board;
  return readSettingsView({ hostPath: paths.hostPath ?? hostFilePath(), settings, queuePath: paths.queuePath, queueMax: store.get().max,
    choicePath: paths.choicePath, ...(paths.pluginRecord !== undefined && { pluginRecord: paths.pluginRecord }), ...(board.problems !== undefined && { problems: board.problems }) });
}

/**
 * What an empty Pick list says. Asked only by a Pick view whose list came back empty, so the name of the key's person costs a request only then. A tracker that cannot say whose key it is, or cannot be asked, leaves the text saying "you": the empty list still names its setting.
 *
 * @param board the board being read
 * @returns the Pick view
 */
async function pickRead(board: ReadBoard): Promise<[number, unknown]> {
  const { settings, source } = board;
  const user = settings.pick === "assigned" && hasFeatures(source, "viewer") ? await viewerOrNull(source) : null;
  const view: PickView = { empty: pickEmptyText(settings.pick, user) };
  return [200, view];
}

/**
 * Who the tracker says the key's person is, or null where it cannot say or the question fails.
 * @param source the tracker whose viewer is asked
 */
async function viewerOrNull(source: Offering<TicketSource, "viewer">): Promise<Awaited<ReturnType<NonNullable<TicketSource["viewer"]>>> | null> {
  try {
    return await source.viewer();
  } catch {
    return null;
  }
}

/**
 * Who holds the open tickets, or the 404 saying this instance counts nobody separately.
 *
 * @param board the board being read
 * @returns the answer
 */
async function peopleRead(board: ReadBoard): Promise<[number, unknown]> {
  if (!board.scopesOnDemand()) return [404, { error: "this instance lists every ticket it has at once, so it counts nobody separately" }];
  return [200, await board.whoHolds()];
}

/**
 * The board's choices and capabilities, as `/api/config` answers them, for the `board` being read. `pickDefault` is the Assignee filter's first choice: the key's own tickets, or every open one.
 * `pickOpen` is what Anyone reads as in the count. `viewer` is the key's person, or null while the tracker cannot say: an instance that sends it names assignees, one that does not is older.
 * The Tickets page asks for readiness scores only while `tickets.readiness` is on (A11-443).
 */
async function configView(board: ReadBoard) {
  const { settings, store, plans, paths } = board;
  const update = board.update();
  return { models: MODELS, efforts: EFFORTS, choice: readChoice(paths.choicePath), max: store.get().max, maxSource: maxSourceAt(paths.queuePath, paths.hostPath ?? hostFilePath()), hostMax: settings.max, terminal: await board.terminalAddress(), plan: settings.plan, planner: plans,
    publish: settings.publish !== null, publisher: publisherStateOf(settings), reviewer: board.pool.reviewerState?.() ?? reviewerStateOf(settings, null), pick: pickLabel(settings.pick), pickDefault: settings.pick === "assigned" ? "you" : "anyone", scopes: board.scopesOnDemand(),
    pickOpen: settings.pick === "assigned" ? "open" : pickLabel(settings.pick), viewer: await board.whoAmI(), projects: board.isProjectsOnDemand(), search: board.searchable(),
    writer: settings.writer !== null, writerDefault: settings.writer === null ? null : { model: settings.writer.model, effort: settings.writer.effort },
    writerGrill: settings.terminal !== null, repos: Object.keys(settings.clones), priorities: PRIORITIES, version: update.version, updateNote: update.note,
    readiness: settings.readiness === true };
}
