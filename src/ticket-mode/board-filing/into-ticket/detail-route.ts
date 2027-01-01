// @ts-check
/**
 * `GET /api/filings` with `text=1` or `id` (HEY-674): the filings of a state, only those that hold a named one when `id` is given, and with `text=1` each member's whole text, severity and repository.
 */
import type { Answer } from "../../board-routes/index.types.ts";
import type { McpRouteDependencies } from "../../board-routes/mcp-routes.types.ts";
import { keysOnBoard } from "../../server/queue-requests.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { filingsRoute } from "../route.ts";
import type { FilingGroupView, FilingsView } from "../route.types.ts";
import { refuse } from "../route/answers.ts";
import { readAll } from "../route/held-read.ts";
import { ACTION_MAX, resolve } from "../route/named.ts";
import type { DetailRequest, FindingsBoard, KeepingDependencies, NamedView } from "./into-ticket.types.ts";
import { wholeTexts } from "./whole-text.ts";

/**
 * The detail of the filings, or undefined for any other request, which the plain route answers.
 * @param dependencies the board's state, clock and queue
 * @param request the request's method, path and search parameters
 */
export async function wholeFilingsRoute(dependencies: McpRouteDependencies, request: DetailRequest): Promise<Answer | undefined> {
  const { method, path, query } = request;
  const isAsked = method === "GET" && path === "/api/filings" && (query.has("text") || query.has("id"));
  if (!isAsked || dependencies.stateDir === undefined) return undefined;
  return detailOf(dependencies as KeepingDependencies, request);
}

async function detailOf({ stateDir, now, queue }: KeepingDependencies, request: DetailRequest): Promise<Answer> {
  const board = { stateDir, now, ...(queue !== undefined && { queue }) };
  const onBoard = queue === undefined ? undefined : () => keysOnBoard(queue());
  const answer = filingsRoute({ stateDir, now, ...(onBoard !== undefined && { onBoard }) }, request) as Answer;
  if (answer[0] !== 200) return answer;
  const named = namedGroupsOf(answer[1] as FilingsView, request.query.getAll("id"));
  if ("refusal" in named) return named.refusal;
  return [200, request.query.has("text") ? await withTexts(board, named.view) : named.view];
}

/** `view` with only the groups that hold one of `ids`, all of them when none is named; or the refusal of the first id that names no filing of the view. */
function namedGroupsOf(view: FilingsView, ids: readonly string[]): NamedView {
  if (ids.length === 0) return { view };
  if (ids.length > ACTION_MAX) return { refusal: refuse(400, `ids must name 1 to ${ACTION_MAX} filings`) };
  const members = view.groups.flatMap(({ members: each }) => each.map((member) => asEntry(member)));
  const resolved = ids.map((id) => resolve(members, id, (named) => `${named} is not a ${view.state === "all" ? "" : `${view.state} `}filing: filings lists them`));
  const refused = resolved.find((each) => "refusal" in each);
  if (refused !== undefined && "refusal" in refused) return refused;
  const wanted = new Set(resolved.map((each) => ("id" in each ? each.id : "")));
  return { view: { ...view, groups: view.groups.filter((group) => group.members.some(({ id }) => wanted.has(id))) } };
}

const asEntry = ({ id, runKey, title }: FilingGroupView["members"][number]): HeldEntry => ({ id, runKey, title, why: "cap", escalation: null, since: null });

/**
 * `view` with each member's whole text, severity and repository.
 * @param board the board's state and queue
 * @param view the filings listed
 */
async function withTexts(board: FindingsBoard, view: FilingsView): Promise<FilingsView> {
  const recorded = new Map(readAll(board.stateDir).entries.map((entry) => [entry.id, entry.severity]));
  const members = view.groups.flatMap((group) => group.members);
  const texts = await wholeTexts(board, members.map(({ id, runKey }) => ({ id, runKey, severity: recorded.get(id) })));
  return { ...view, groups: view.groups.map((group) => ({ ...group, members: group.members.map((member) => ({ ...member, ...texts.get(member.id) })) })) };
}
