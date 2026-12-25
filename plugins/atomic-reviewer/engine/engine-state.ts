/**
 * What the port keeps of the engines (HEY-397), in `reviewer-engines.json` in the plugin's state folder: the hold a limit message put on each engine, and for each seat the head, engine and model of its
 * reviewer. A file that cannot be read is logged and read as holding nothing, so it never stops a review.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Engine, Holds } from "./engine-choice.ts";

/** The reviewer a seat was last started with. */
export type SeatEngine = Readonly<{ head: string; engine: Engine; model: string }>;

/** `counted` is, by seat label, the head whose limit message already put its hold on. */
export type EngineState = Readonly<{ holds: Holds; seats: Readonly<Record<string, SeatEngine>>; counted: Readonly<Record<string, string>> }>;

/** Where the state is kept, and how a failure to read it is said. */
export type EngineFile = Readonly<{ stateDir: string; log: (line: string) => void }>;

const NOTHING: EngineState = { holds: {}, seats: {}, counted: {} };

/**
 * The file's path in `stateDir`.
 * @param stateDir the plugin's state folder
 */
export const enginesPath = (stateDir: string): string => join(stateDir, "reviewer-engines.json");

/**
 * Holds `engine` until `until`, keeping a longer hold it already has. A `seat` whose message was counted holds nothing again: its pane goes on showing the line, and each look would else renew the hold for ever.
 * @param file where it is kept
 * @param engine the engine that showed a limit message
 * @param limit when the hold ends and, for a message in a pane, whose it is
 * @param limit.until when the hold ends, epoch ms
 * @param limit.seat the label and head of the reviewer that showed it
 * @param limit.seat.label its seat's label
 * @param limit.seat.head the head it reviews
 */
export function holdEngine(file: EngineFile, engine: Engine, { until, seat }: { until: number; seat?: { label: string; head: string } }): void {
  const state = readEngines(file);
  if (seat !== undefined && state.counted[seat.label] === seat.head) return;
  const counted = seat === undefined ? state.counted : { ...state.counted, [seat.label]: seat.head };
  writeEngines(file, { ...state, counted, holds: { ...state.holds, [engine]: Math.max(until, state.holds[engine] ?? 0) } });
}

/**
 * The state as the file holds it now.
 * @param file where it is kept
 * @param file.stateDir the plugin's state folder
 * @param file.log says why it could not be read
 */
export function readEngines({ stateDir, log }: EngineFile): EngineState {
  const path = enginesPath(stateDir);
  return existsSync(path) ? parsedState(path, log) : NOTHING;
}

/** The state in the file at `path`, or nothing held where `log` is told why it could not be read. */
function parsedState(path: string, log: EngineFile["log"]): EngineState {
  try {
    return stateIn(path);
  } catch (err) {
    log(`${path} could not be read, so no engine is held: ${reasonOf(err)}`);
    return NOTHING;
  }
}

function stateIn(path: string): EngineState {
  return { ...NOTHING, ...(JSON.parse(readFileSync(path, "utf8")) as Partial<EngineState>) };
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Writes `state` to the file in `stateDir`. A write that fails is told to `log` and stops no review: the next read then holds what it held before. */
function writeEngines({ stateDir, log }: EngineFile, state: EngineState): void {
  const path = enginesPath(stateDir);
  const failed = writeFailure(path, `${JSON.stringify(state, null, 2)}\n`);
  if (failed !== null) log(`${path} could not be written: ${failed}`);
}

/** Null when `text` is now the file at `path`, else why not. */
function writeFailure(path: string, text: string): string | null {
  try {
    replace(path, text);
    return null;
  } catch (err) {
    return reasonOf(err);
  }
}

/** Writes `text` beside `path` and renames it over. */
function replace(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

/**
 * Keeps what the reviewer of the seat `label` was started with.
 * @param file where it is kept
 * @param label the seat's label
 * @param seat the head, engine and model
 */
export function keepSeat(file: EngineFile, label: string, seat: SeatEngine): void {
  const state = readEngines(file);
  const counted = Object.fromEntries(Object.entries(state.counted).filter(([each]) => each !== label));
  writeEngines(file, { ...state, counted, seats: { ...state.seats, [label]: seat } });
}

/**
 * The reviewer kept for the seat `label` at `head`, or null.
 * @param file where it is kept
 * @param label the seat's label
 * @param head the head asked about
 */
export function seatEngineAt(file: EngineFile, label: string, head: string): SeatEngine | null {
  const seat = readEngines(file).seats[label];
  return seat?.head === head ? seat : null;
}
