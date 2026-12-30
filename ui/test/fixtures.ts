/**
 * The stand-in instances the checks of the shell run against: connections, tickets, the drawn boards, and a `fetch` that answers from them.
 *
 * Only the fields the shell reads are filled, so the fixtures are cast to the server's types: a field the shell starts to read that is missing here fails its check.
 */

import type { Fetch } from "../src/api/request.types.ts";
import type { ConfigView, QueueView, TicketView, ViewConnection } from "../src/api/types.ts";
import type { FillerOptions, RecordingFetch, Request, RouteAnswer, Stand, StandAnswerer, TicketFields, TicketsBoardOptions } from "./fixtures.types.ts";
import { config, queueOf, VIEWER } from "./fixtures/stand-defaults.ts";
import { answerFor } from "./fixtures/stand-routes.ts";

export const PERSONAL: ViewConnection = { name: "personal", kind: "ssh" };
export const WORK: ViewConnection = { name: "work", kind: "https" };
export const OTHER = { id: "u-other", name: "Someone" };

/** A stand-in for the tab the page opens in a click, showing `href`. */
export const standInTab = (href = "") => ({ closed: false, close: rstest.fn(), location: { href } });

/**
 * `/api/config` as an instance that queues, plans and writes answers it: the models and efforts the queue options offer, and the defaults they start from.
 * @param fields the config fields that replace the defaults
 */
export const queueingConfig = (fields: Partial<ConfigView> = {}): ConfigView => config({
  models: ["sonnet", "opus"], efforts: ["low", "medium", "high"], choice: { model: "sonnet", effort: "high", planModel: "opus", planEffort: "low", writerModel: "", writerEffort: "" },
  planner: true, plan: "plan", pick: "assigned to you", pickOpen: "open", scopes: false, writer: true, writerGrill: true, terminal: null, ...fields,
} as Partial<ConfigView>);

/**
 * The body of a request as JSON, or undefined when it has none.
 * @param init the request's init, whose body is JSON text when it has one
 */
const bodyOf = (init: RequestInit | undefined): unknown => (typeof init?.body === "string" ? JSON.parse(init.body) : undefined);

/**
 * A `fetch` that answers from the stand, and records the path of every request it was given and, in `requests`, each with its method and body.
 * @param stand the stand-in instance to answer from
 */
export function standFetch(stand: Stand): RecordingFetch {
  const paths: string[] = [];
  const requests: Request[] = [];
  return Object.assign(serveFrom(stand, paths, requests) as Fetch, { paths, requests });
}

function serveFrom(stand: Stand, paths: string[], requests: Request[]): StandAnswerer {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input);
    const request = { method: init?.method ?? "GET", body: bodyOf(init) };
    paths.push(path);
    requests.push({ ...request, path });
    if (isHeld(stand, path, request.method)) return new Promise<Response>(() => undefined);
    return responseFor(answerFor(stand, path, request), path);
  };
}

function isHeld(stand: Stand, path: string, method: string): boolean {
  return (stand.holdInstance === true && path !== "/api/connections") || (stand.holdQueue === true && path.endsWith("/api/queue") && method === "GET");
}

function responseFor(answer: RouteAnswer | null, path: string): Response {
  return answer === null ? Response.json({ error: `no route ${path}` }, { status: 404 }) : new Response(answer.body, { status: answer.status, headers: { "Content-Type": "application/json" } });
}

/**
 * An instance sized as the boards draw theirs: 37 tickets assigned to you in a11ign (15, 9, 6, 3, 2 and 1 by goal, and one with none), 8, 1 and 1 in three other projects, and three
 * runs running. The sidebar a page check captures then has the numbers of the boards' sidebar, so the two can be set side by side.
 * @param connection the connection the stand's one instance is named by
 */
export function boardSizedStand(connection: ViewConnection = PERSONAL): Stand {
  const goals: readonly (readonly [string, number])[] = [["Clean boundaries", 15], ["Fleet", 9], ["Old org gate (review)", 6], ["v3: outside adopter", 3], ["Capture quality", 2], ["NVDA emulator", 1]];
  const tickets: TicketView[] = [];
  const next = () => `A11-${tickets.length + 1}`;
  for (const [goal, count] of goals) for (let made = 0; made < count; made += 1) tickets.push(ticket({ key: next(), goals: [goal] }));
  tickets.push(ticket({ key: next() }));
  for (const [project, count] of [["agent-org", 8], ["announcement-emulator", 1], ["auth-capture-check", 1]] as const) for (let made = 0; made < count; made += 1) tickets.push(ticket({ key: next(), project }));
  return { connections: [connection], instances: { [connection.name]: { config: config(), tickets, queue: queueOf("running", "running", "running", "queued") } } };
}

/**
 * A ticket of the Pick list: its project, who has it, and its Goal labels. Any other field of a ticket can be given, and a `labels` list adds to the goals.
 * @param fields the ticket's fields, as the Pick list draws them
 * @param fields.key the ticket's key
 * @param fields.project the project the ticket is in, a11ign by default
 * @param fields.assignee who has the ticket, the viewer by default
 * @param fields.goals the names of the Goal labels it has
 * @param fields.labels the labels it has beyond its Goal labels
 * @param fields.rest any other field of the ticket
 */
export function ticket({ key, project = "a11ign", assignee = VIEWER, goals = [], labels: others = [], ...rest }: TicketFields): TicketView {
  const labels = [...goals.map((name) => ({ name, group: "Goal" })), ...others];
  return { key, title: `Title of ${key}`, description: "", url: "", branch: "", status: "Backlog", statusOrder: 1, team: "A11", project, priority: 0, parent: null, labels, assignee, ...rest } as TicketView;
}

/**
 * A fixture ticket nobody holds: `fields` are the ticket's fields as `ticket` takes them, and it names no assignee, which `ticket` does not take since its own default is the viewer.
 * @param fields the fields of the ticket, without its assignee
 */
export function unassignedTicket(fields: Omit<TicketFields, "assignee">): TicketView {
  return { ...ticket(fields), assignee: undefined };
}

/** The rows the Tickets board draws, by key, title and goal: the first of the 25 in its Backlog section. `A11-24` has ten open sub-issues, `A11-180` is on the queue and `A11-53` has an open decision. */
const BOARD_ROWS: readonly (readonly [string, string, string | null])[] = [
  ["A11-24", "agent-org stands alone: a11ign runs product checks only, and the org acts on it from outside", "Clean boundaries"],
  ["A11-180", "lab's cross-repo leg runs old-org tests against agent-org's internals and goes red on every atomaut release", null],
  ["A11-65", "INCIDENT 2026-10-06: the agents host hung for 2 h 15 min unnoticed and fleet auto-off refused for ~12 h unread; the record, the corrected measurements and the class-fix rows (chairman, via ceo)", "Fleet"],
  ["A11-63", "The screen loop's observation names an unnamed alert from the text beneath it, as the CLI's screenOf already does (from #5564)", "Capture quality"],
  ["A11-62", "auth-capture-check is a declared code repository, so a row whose Region is in it opens without an Outside-Region line (from #5703)", "Old org gate (review)"],
  ["A11-54", "ceo's ruling: trunk.yml's trunkBuildTest stays unscoped for now: it is not duplicate work, the merge queue's own check is scoped too", "Old org gate (review)"],
  ["A11-53", "An authenticated run on a private repository, written down and verified cold: a fresh session performs it from the document alone, twice", "v3: outside adopter"],
  ["A11-50", "Label all fifteen worker boxes with their UniFi names", "Fleet"],
  ["A11-32", "Run the outsider test for real and record it (a11ign#4425 done-when 6)", "Clean boundaries"],
  ["A11-30", "Renovate opens no PROJECT_REF bump on agent-org: read why and fix it, so agent-org#1267 can proceed", "Clean boundaries"],
  ["A11-29", "Verify The weekly token-cost unit misses a CI-health comment that lands after its last Monday start (follow-up to a11ign#5290)", "Old org gate (review)"],
  ["A11-27", "Re-lay the control plane's two timer units from /root/control and give the patch window A11Y_PVE_KEY (live half of a11ign#5506)", "Fleet"],
];

const TEN_SUB_ISSUES = Array.from({ length: 10 }, (_, index) => `A11-9${index}`);

/**
 * The instance the Tickets boards draw: 37 tickets assigned to you in a11ign (25 in Backlog, the rows of the board first, and 12 in Todo), 8, 1 and 1 in three other projects, three runs
 * running and one finished, and `queue` as given. A11-180 is on the queue. `assigned` is false for the instance of the empty board, whose tickets are all someone else's. The goal counts the first twelve leave of the board's (15, 9, 6, 3, 2 and 1) are spread over the rest of the 37.
 * @param options the flags the instance is drawn with
 * @param options.paused whether the queue is paused
 * @param options.assigned whether the tickets are the viewer's
 */
export function ticketsBoardStand({ paused = false, assigned = true }: TicketsBoardOptions = {}): Stand {
  const owner = assigned ? VIEWER : OTHER;
  const first = boardRowTickets(owner);
  const goals = [...Array.from({ length: 12 }, () => "Clean boundaries"), ...Array.from({ length: 6 }, () => "Fleet"), ...Array.from({ length: 3 }, () => "Old org gate (review)"), ...Array.from({ length: 2 }, () => "v3: outside adopter"), "Capture quality", "NVDA emulator"];
  const filler = ({ count, status, statusOrder, from }: FillerOptions) => Array.from({ length: count }, (_, index) => ticket({ key: `A11-${from + index}`, title: `Another ticket, ${from + index}`, status, statusOrder, assignee: owner, goals: [goals[(from === 100 ? 0 : 13) + index]] }));
  const others = (project: string, count: number, from: number) => Array.from({ length: count }, (_, index) => ticket({ key: `A11-${from + index}`, title: `A ticket of ${project}`, project, assignee: owner }));
  const tickets = [...first, ...filler({ count: 13, status: "Backlog", statusOrder: 1, from: 100 }), ...filler({ count: 12, status: "Todo", statusOrder: 2, from: 200 }), ...others("agent-org", 8, 300), ...others("announcement-emulator", 1, 400), ...others("auth-capture-check", 1, 410)];
  const queue = { entries: [{ ticket: { key: "A11-180" }, phase: "finished" }, ...queueOf("running", "running", "running").entries], paused } as unknown as QueueView;
  return { connections: [PERSONAL], instances: { personal: { config: queueingConfig(), tickets, queue } } };
}

function boardRowTickets(owner: TicketFields["assignee"]) {
  return BOARD_ROWS.map(([key, title, goal]) => ticket({
    key, title, goals: goal === null ? [] : [goal], assignee: owner, url: `https://linear.app/a11ign/issue/${key}`,
    ...(key === "A11-24" && { children: TEN_SUB_ISSUES }),
    ...(key === "A11-53" && { needsDecision: { kind: "open", reason: "Two readings of the ticket" } }),
  } as never));
}
