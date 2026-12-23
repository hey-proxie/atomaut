// @ts-check
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { UNROUTED_WAIT_SIGNAL, WAIT_KINDS, WAIT_LIMIT_MS, type FiringWait, type WaitKind } from "./detect.ts";

/**
 * One kind's record: the generation of its ticket, the ids of the cases its ticket's text or comments name, and in `told` those the closed tickets of earlier generations named, which this generation's ticket never names
 * again, however long it waits to be asked for (HEY-8). `told` is empty or absent for a first generation, and absent in a file written before it was kept.
 * The writer's request is keyed by kind and generation, so a kind whose ticket was closed is filed again as the next generation.
 */
export type KindRecord = Readonly<{ generation: number; reported: readonly string[]; told?: readonly string[] }>;

/**
 * The file's three parts: `seen` is when the sweep first saw each case that the board records no start for, `kinds` is for each kind of wait its ticket's generation and the cases already reported to it, so one case is told once, and `firing` is the signal's last reading, which `GET /api/unrouted-waits` serves and the board's pool bar and health page show.
 */
export type WaitsState = Readonly<{ seen: Readonly<Record<string, number>>; kinds: Readonly<Partial<Record<WaitKind, KindRecord>>>; firing: readonly FiringWait[] }>;

export const emptyWaitsState = (): WaitsState => ({ seen: {}, kinds: {}, firing: [] });

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isIds = (value: unknown): boolean => Array.isArray(value) && value.every((id) => typeof id === "string");

const isKindRecord = (value: unknown): boolean => isPlainObject(value) && Number.isInteger(value.generation) && isIds(value.reported) && (value.told === undefined || isIds(value.told));

const isFiring = (value: unknown): boolean => isPlainObject(value) && typeof value.id === "string" && typeof value.since === "number" && WAIT_KINDS.includes(value.kind as WaitKind);

/**
 * Whether the parsed file has the three parts of the file, each of its own shape.
 * @param value the parsed file, not yet known to have that shape
 */
const hasParts = (value: unknown): value is Record<"seen" | "kinds", Record<string, unknown>> & { firing: unknown[] } =>
  isPlainObject(value) && [value.seen, value.kinds].every(isPlainObject) && Array.isArray(value.firing);

/**
 * Replace the file whole: write beside it, then rename over it.
 * @param path the file to replace
 * @param state the whole state to write
 */
export function saveWaitsState(path: string, state: WaitsState): void {
  mkdirSync(dirname(path), { recursive: true });
  const next = `${path}.next`;
  writeFileSync(next, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(next, path);
}

/** What `GET /api/unrouted-waits` answers: the signal's name, its limit in minutes, and each wait that has lasted past it, longest first. */
export type UnroutedWaitsView = Readonly<{ signal: typeof UNROUTED_WAIT_SIGNAL; limitMinutes: number; firing: readonly FiringWait[] }>;

/**
 * The view of a state. PURE.
 * @param state the state to view
 */
export const waitsViewOf = (state: WaitsState): UnroutedWaitsView => ({ signal: UNROUTED_WAIT_SIGNAL, limitMinutes: WAIT_LIMIT_MS / 60_000, firing: [...state.firing].sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1)) });

/**
 * `GET /api/unrouted-waits`: the signal's last reading, from the sweep's file. Undefined when the request names another route. A file that cannot be read THROWS, which the board answers with a 500 and the sentence: an empty
 * answer would say nothing waits.
 * @param queuePath the queue's file, beside which the sweep's file lies
 * @param method the request's HTTP method
 * @param path the request's path
 */
export function unroutedWaitsRoute(queuePath: string, method: string, path: string): [number, UnroutedWaitsView] | undefined {
  if (method !== "GET" || path !== "/api/unrouted-waits") return undefined;
  return [200, waitsViewOf(loadWaitsState(waitsPathOf(queuePath)))];
}

/**
 * The state on disk, or an empty one when there is no file. A file that cannot be read THROWS: read as empty it would start every wait's clock again and file every kind's ticket again.
 * @param path the file to read
 */
export function loadWaitsState(path: string): WaitsState {
  if (!existsSync(path)) return emptyWaitsState();
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isWaitsState(parsed)) throw new Error(`${path} is not a record of the unrouted waits`);
  return parsed;
}

/**
 * Whether `value` is what {@link saveWaitsState} writes. A part that is missing or malformed is not empty.
 * @param value the parsed file, not yet known to be a state
 */
function isWaitsState(value: unknown): value is WaitsState {
  if (!hasParts(value)) return false;
  return Object.values(value.seen).every((at) => typeof at === "number") && Object.entries(value.kinds).every(([kind, record]) => WAIT_KINDS.includes(kind as WaitKind) && isKindRecord(record)) && value.firing.every(isFiring);
}

/**
 * The file the sweep keeps its state in: beside the queue.
 * @param queuePath the queue's file
 */
export const waitsPathOf = (queuePath: string): string => join(dirname(queuePath), "unrouted-waits.json");
