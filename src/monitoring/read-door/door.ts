/**
 * The read door (HEY-592): what stands at the store's end of the shipping host's metrics forward. It passes the shipper's figures on to the collector and answers three reads of its own, and has no other route, so no
 * writing or deleting endpoint of a store can be reached through it. Whatever can reach the shipping host's loopback can ask it, so it alone decides what is read, how much, and what is hidden.
 * @module
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { refusal } from "./answers.ts";
import { iso } from "./asked.ts";
import type { AskedPath, Door, DoorOptions, ReadAnswer, ReadInput, ReadLog, ReadRequest } from "./door.types.ts";
import { figuresRead } from "./figures/figures.ts";
import { DOOR_LIMITS, READS_AT_ONCE } from "./limits.ts";
import { errorsRead } from "./log-reads/errors-read.ts";
import { linesRead } from "./log-reads/lines-read.ts";
import { passOn } from "./pass-on.ts";
import { PROBE_PATH } from "./probe-path.ts";
import { slotsOf } from "./slots.ts";
import type { Release } from "./slots.types.ts";

const WRITE_PATH = "/api/v1/write";
/** The three reads, matched exactly on the path as received. */
const READS = new Map([[`${PROBE_PATH}/errors`, errorsRead], [`${PROBE_PATH}/lines`, linesRead], [`${PROBE_PATH}/figures`, figuresRead]]);
/** The one method of each path the door has. */
const METHODS: ReadonlyMap<string, string> = new Map([[PROBE_PATH, "GET"], [WRITE_PATH, "POST"], ...READS.keys().map((path) => [path, "GET"] as const)]);

/** The door over `options`, not yet listening. */
export function createReadDoor(options: DoorOptions): Server {
  const door: Door = { options, slots: slotsOf(READS_AT_ONCE, options.limits?.waitMs ?? DOOR_LIMITS.waitMs) };
  return createServer((request, response) => {
    void handledAlone(request, response, door);
  });
}

/** Answers `request` on `response` over `door`. A request that fails ends alone: the door carries the shipper's figures and must stay up. */
async function handledAlone(request: IncomingMessage, response: ServerResponse, door: Door): Promise<void> {
  try {
    await handled(request, response, door);
  } catch {
    response.destroy();
  }
}

async function handled(request: IncomingMessage, response: ServerResponse, door: Door): Promise<void> {
  const asked = askedOf(request.url ?? "");
  const method = METHODS.get(asked.path);
  if (method === undefined) return send(response, refusal(404, "the read door has no such path"));
  if (request.method !== method) return send(response, refusal(405, `the read door takes only ${method} on ${asked.path}`));
  if (asked.path === WRITE_PATH) return passOn(`${door.options.stores.write}${WRITE_PATH}`, request, response);
  send(response, await answerOf(asked, door));
}

function askedOf(url: string): AskedPath {
  const mark = url.indexOf("?");
  if (mark === -1) return { path: url, parameters: new URLSearchParams() };
  return { path: url.slice(0, mark), parameters: new URLSearchParams(url.slice(mark + 1)) };
}

function send(response: ServerResponse, { status, body }: ReadAnswer): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/** The answer of the read at `path` with `parameters` over `door`, or of the probe, which is the one path that reads nothing. */
function answerOf({ path, parameters }: AskedPath, door: Door): Promise<ReadAnswer> {
  const read = READS.get(path);
  if (read === undefined) return Promise.resolve({ status: 200, body: { door: 1 } });
  return inTurn({ name: path.slice(PROBE_PATH.length + 1), read, parameters }, door);
}

/** The answer of `request` over `options`, run when one of the `slots` is free. */
async function inTurn(request: ReadRequest, { options, slots }: Door): Promise<ReadAnswer> {
  const release = await slots();
  if (release === null) return refusal(503, "the read door is busy with two other reads: ask again");
  return released(logged(request, options), release);
}

async function released(answer: Promise<ReadAnswer>, release: Release): Promise<ReadAnswer> {
  try {
    return await answer;
  } finally {
    release();
  }
}

/** The answer of the `read` called `name` with `parameters` over the `stores`, the `limits` and the floor in `directory`, at the time `now` says, with its one log line, which `say` writes. */
async function logged({ name, read, parameters }: ReadRequest, { now = Date.now, say = (line: string) => console.log(line), directory, stores, limits }: DoorOptions): Promise<ReadAnswer> {
  const started = now();
  const input: ReadInput = { parameters, now: started, directory, stores, limits: { ...DOOR_LIMITS, ...limits } };
  const answer = await readOrFailed(read, input);
  say(logLine(name, answer, now() - started));
  return answer;
}

async function readOrFailed(read: ReadRequest["read"], input: ReadInput): Promise<ReadAnswer> {
  try {
    return await read(input);
  } catch {
    return refusal(500, "the read door failed on this read");
  }
}

/** What the door logs of the read `name`, which took `tookMs`: its `status`, or what its `log` says, never the text looked for, the expression or a row. */
function logLine(name: string, { status, log }: ReadAnswer, tookMs: number): string {
  const what = log === undefined ? `answered ${status}` : readWords(log);
  return `read door: ${name} ${what} in ${tookMs} ms level=${status >= 500 ? "warn" : "info"}`;
}

/** The window from `sinceMs` to `untilMs`, the `rows`, what was `hidden` where the read may say it, and what was `cut`. */
function readWords({ sinceMs, untilMs, rows, hidden, cut }: ReadLog): string {
  const left = hidden === undefined ? "" : ` ${hidden} hidden,`;
  return `${iso(sinceMs)} to ${iso(untilMs)}: ${rows} rows,${left} cut: ${cut.join("; ") || "nothing"}`;
}
