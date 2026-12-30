/**
 * The routes of `check_here` (HEY-580). The start sits under `/api/queue/<from>/`, which the ticket hook refuses to every run (`BOARD_ROUTE_REFUSAL`): only a person's session asks a board to run a check.
 */
// @ts-check
import { VERIFIER_EFFORT, VERIFIER_MODEL } from "../after-merge/verify/check-runs.ts";
import type { Json } from "../board-routes/local-http.types.ts";
import type { Queue, WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import { queueWriter, writerOf } from "../queue-store/queue.ts";
import { shortRunTurns } from "../short-run-turn/turn.ts";
import type { Asked, HereBoard, HereCall, HereRequest } from "./check-here.types.ts";
import { HERE_DEFAULT_MINUTES } from "./settle.ts";
import { changeHereCalls, checksHerePath, loadHereCalls, withCall } from "./store.ts";

/** The most runs of `check_here` unfinished at once. They do not count toward the board's own check runs, nor those toward these. */
export const MAX_HERE_RUNS = 2;

/** The longest a run may be given, as a verifier's limit is. */
export const MAX_MINUTES = 60;
/** The longest a check's text may be. */
export const MAX_CHECK_CHARS = 4000;
const START = /^\/api\/queue\/([A-Za-z0-9_-]{1,40})\/check-here$/;
const ONE = /^\/api\/checks-here\/([A-Za-z0-9_-]+)$/;
const LIST = "/api/checks-here";
const TICKET_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

/**
 * The routes of `check_here`, or undefined when the request names none of them.
 * @param board what the routes need of the board
 * @param request the request's method, path and body
 */
export async function checkHereRoute(board: HereBoard, request: HereRequest): Promise<[number, unknown] | undefined> {
  if (request.method === "GET") return read(board, request.path);
  const named = START.exec(request.path);
  if (named === null || request.method !== "POST") return undefined;
  const asked = askedOf(named[1], request.body);
  return typeof asked === "string" ? [400, { error: asked }] : start(board, asked);
}

/** The read of one call of `board`, or of all of them, as `path` says. */
async function read(board: HereBoard, path: string): Promise<[number, unknown] | undefined> {
  const named = ONE.exec(path);
  if (path !== LIST && named === null) return undefined;
  const { calls } = await loadHereCalls(checksHerePath(board.settings.stateDir));
  if (named === null) return [200, { checks: calls.map((call) => viewOf(board, call)) }];
  const found = calls.find((call) => call.id === named[1]);
  return found === undefined ? [404, { error: `the board has no check ${named[1]}: it keeps one for 30 days` }] : [200, viewOf(board, found)];
}

/** A `call` of `board` as a reader is told it: where it stands, and its result once there is one. */
function viewOf(board: HereBoard, call: HereCall): object {
  const { result, ...asked } = call;
  if (result !== undefined) return { ...asked, state: "ended", ...result };
  const waits = waitsFor(board, call.id);
  return { ...asked, ...(waits === null ? { state: "running" } : { state: "queued", waits }) };
}

/** What `body` asks for on behalf of `from`, or why it is refused. */
function askedOf(from: string, body: Json): Asked | string {
  const { check, minutes = HERE_DEFAULT_MINUTES, confirm } = body;
  if (confirm !== true) return "check_here needs confirm: true";
  if (!TICKET_KEY.test(from)) return `from is the ticket that asks, such as HEY-568, not ${JSON.stringify(from)}`;
  if (!isCheckText(check)) return `check is the text of the check, of at most ${MAX_CHECK_CHARS} characters`;
  if (!isMinutes(minutes)) return `minutes is a whole number from 1 to ${MAX_MINUTES}`;
  return { check: check.trim(), from, minutes };
}

/** Whether `check` is a text a run can be given. */
function isCheckText(check: unknown): check is string {
  return typeof check === "string" && check.trim() !== "" && check.length <= MAX_CHECK_CHARS;
}

/** Whether `minutes` is a time limit a run can be given. */
function isMinutes(minutes: unknown): minutes is number {
  return typeof minutes === "number" && Number.isSafeInteger(minutes) && minutes >= 1 && minutes <= MAX_MINUTES;
}

/** Queue on `board` the run of one call, as `asked`, and keep its record. The record is asked for before anything else can run, so a later read of the calls waits for it. */
async function start(board: HereBoard, asked: Asked): Promise<[number, unknown]> {
  const path = checksHerePath(board.settings.stateDir);
  const { calls } = await loadHereCalls(path);
  const busy = underWay(board.store.get());
  if (busy.length >= MAX_HERE_RUNS) return [409, { error: refusalOf(busy) }];
  const id = freshId(board, calls);
  queueRun(board, id, asked);
  await changeHereCalls(path, (file) => withCall(file, { id, ...asked, askedAt: board.now() }));
  board.wake();
  return [200, { id, waits: waitsFor(board, id) }];
}

/** Queue on `board` the run `id` of the call `asked`. */
function queueRun(board: HereBoard, id: string, asked: Asked): void {
  const { check, from, minutes } = asked;
  const run = { id, request: `Check for ${from}: ${check}`.slice(0, 400), mode: "here" as const, from, check, minutes, placement: "auto" as const, form: {}, model: VERIFIER_MODEL, effort: VERIFIER_EFFORT };
  board.store.set(queueWriter(board.store.get(), run, board.now()));
}

/** Why another call is refused while the runs `busy` are under way. */
function refusalOf(busy: readonly WriterRun[]): string {
  const named = busy.map((run) => `${run.id} for ${run.from ?? "?"}`).join(" and ");
  return `${busy.length} checks are under way already, ${named}: read one with check_here {id}, then call again`;
}

/** The unfinished runs of `check_here` on `queue`. */
function underWay(queue: Queue): WriterRun[] {
  return (queue.writers ?? []).filter((run) => run.mode === "here" && run.phase !== "finished");
}

/** An id that no run of `board` and no kept call of `calls` holds. */
function freshId(board: HereBoard, calls: readonly HereCall[]): string {
  const taken = new Set([...calls, ...(board.store.get().writers ?? [])].map(({ id }) => id));
  let counter = 0;
  while (taken.has(`h${board.now().toString(36)}${counter}`)) counter += 1;
  return `h${board.now().toString(36)}${counter}`;
}

/** What the run `id` of `board`, when it is queued, waits for; null when it does not wait. */
function waitsFor(board: HereBoard, id: string): string | null {
  const queue = board.store.get();
  if (writerOf(queue, id)?.phase !== "queued") return null;
  return shortRunTurns(queue, board.now()).find((turn) => turn.id === id)?.hold ?? "a free worker slot";
}
