/**
 * The read door (HEY-592): what stands at the store's end of the shipping host's metrics forward. It passes the shipper's figures on to the collector and answers three reads of its own, and has no other route, so no
 * writing or deleting endpoint of a store can be reached through it. Whatever can reach the shipping host's loopback can ask it, so it alone decides what is read, how much, and what is hidden.
 * @module
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { iso } from "./asked.ts";
import type { DoorOptions, Read, ReadAnswer, ReadInput, ReadLog } from "./door.types.ts";
import { figuresRead } from "./figures.ts";
import { DOOR_LIMITS, READS_AT_ONCE } from "./limits.ts";
import { errorsRead, linesRead, refusal } from "./log-reads.ts";
import { passOn } from "./pass-on.ts";
import { slotsOf } from "./slots.ts";
import type { Slots } from "./slots.types.ts";

export const PROBE_PATH = "/read/v1";
const WRITE_PATH = "/api/v1/write";
/** The three reads, matched exactly on the path as received. */
const READS: ReadonlyMap<string, Read> = new Map([[`${PROBE_PATH}/errors`, errorsRead], [`${PROBE_PATH}/lines`, linesRead], [`${PROBE_PATH}/figures`, figuresRead]]);
/** The one method of each path the door has. */
const METHODS: ReadonlyMap<string, string> = new Map([[PROBE_PATH, "GET"], [WRITE_PATH, "POST"], ...[...READS.keys()].map((path) => [path, "GET"] as const)]);

/** The door over `options`, not yet listening. */
export function createReadDoor(options: DoorOptions): Server {
  const slots = slotsOf(READS_AT_ONCE, options.limits?.waitMs ?? DOOR_LIMITS.waitMs);
  return createServer((request, response) => {
    // A request that fails ends alone: the door carries the shipper's figures and must stay up.
    handled(request, response, { options, slots }).catch(() => response.destroy());
  });
}

function send(response: ServerResponse, { status, body }: ReadAnswer): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

async function handled(request: IncomingMessage, response: ServerResponse, { options, slots }: { options: DoorOptions; slots: Slots }): Promise<void> {
  const url = request.url ?? "";
  const mark = url.indexOf("?");
  const path = mark === -1 ? url : url.slice(0, mark);
  const method = METHODS.get(path);
  if (method === undefined) return send(response, refusal(404, "the read door has no such path"));
  if (request.method !== method) return send(response, refusal(405, `the read door takes only ${method} on ${path}`));
  if (path === WRITE_PATH) return passOn(`${options.stores.write}${WRITE_PATH}`, request, response);
  const read = READS.get(path);
  if (read === undefined) return send(response, { status: 200, body: { door: 1 } });
  const params = new URLSearchParams(mark === -1 ? "" : url.slice(mark + 1));
  send(response, await readInTurn({ name: path.slice(PROBE_PATH.length + 1), read, params }, options, slots));
}

/** The answer of `read`, run when a slot is free, with its one log line. */
async function readInTurn({ name, read, params }: { name: string; read: Read; params: URLSearchParams }, options: DoorOptions, slots: Slots): Promise<ReadAnswer> {
  const { now = Date.now, say = (line: string) => console.log(line), directory, stores } = options;
  const release = await slots();
  if (release === null) return refusal(503, "the read door is busy with two other reads: ask again");
  const started = now();
  try {
    const input: ReadInput = { params, now: started, directory, stores, limits: { ...DOOR_LIMITS, ...options.limits } };
    const answer = await read(input).catch(() => refusal(500, "the read door failed on this read"));
    say(logLine(name, answer, now() - started));
    return answer;
  } finally {
    release();
  }
}

/** What the door logs of one read: never the text looked for, the expression or a row. */
function logLine(name: string, { status, log }: ReadAnswer, tookMs: number): string {
  const what = log === undefined ? `answered ${status}` : windowWords(log);
  return `read door: ${name} ${what} in ${tookMs} ms level=${status >= 500 ? "warn" : "info"}`;
}

const windowWords = ({ sinceMs, untilMs, rows, cut, hidden }: ReadLog): string => `${iso(sinceMs)} to ${iso(untilMs)}: ${rows} rows, ${hidden} hidden, cut: ${cut.join("; ") || "nothing"}`;
