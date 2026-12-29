/**
 * The units of the board's own host that failed and are gone from it since, as a transient unit of a test is (HEY-454): nothing can start such a unit again, so its "stays failed" alert would stand until its lines
 * age out. Only the unit's own host can ask systemd, so its board says them in its log, which the log shipper carries to the store, where `failure-alerts/removed-units.ts` reads them.
 * @module
 */
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { levelLine } from "../../lib/text/level-line.ts";
import { isName } from "../failure-alerts/errors.ts";
import { messageOf } from "../pool/pool-state.ts";
import type { Failure, GoneMemory, GoneSaid, GoneSweep, GoneUnit } from "./gone-units.types.ts";
import type { UnitsDownSeams } from "./own-host.types.ts";
import type { HostLine, UnitAt } from "./store.types.ts";
import type { Board } from "./sync.types.ts";

/** The journal's id of the entry systemd writes when it marks a unit failed. `vector.yaml.in` marks the same id `failed`. */
export const UNIT_FAILED_MESSAGE_ID = "d9b373ed55a64feb8242e02dbe79a49c";
export const GONE_START = "units gone: ";
/** The most lines one look is cut into, and so the most the reader asks for. */
export const GONE_PARTS = 16;
/** The most of the names one line holds: the journal cuts a line at 48 KiB, and a cut line is not read. */
const NAMES_PER_LINE = 40_000;
/** How often the host is looked at. */
const LOOK_MS = 600_000;
/** How far back a failure counts: the range of the alert. */
const FAILED_AGE_MS = 3 * 86_400_000;

const memories = new WeakMap<Board, GoneMemory>();

/**
 * Say in the board's log which of this host's failed units are gone, at most every ten minutes and when that changes. A board with no journal to ask, or not on Linux, says nothing; a read that fails says nothing
 * of the units, and is logged once until a read works.
 * @param context the board
 */
export async function sayGoneUnits(context: Board): Promise<void> {
  const { unitsDown: seams } = context.deps;
  if (seams?.failures === undefined || seams.platform !== "linux") return;
  const at = context.now();
  const memory = memories.get(context);
  if (memory?.lookedAt !== undefined && at - memory.lookedAt < LOOK_MS) return;
  const looking = { ...memory, lookedAt: at };
  memories.set(context, looking);
  memories.set(context, await look({ seams, failures: seams.failures, memory: looking, at }));
}

/** What the board remembers once it has made the look `sweep`. */
async function look(sweep: GoneSweep): Promise<GoneMemory> {
  try {
    return { ...sweep.memory, written: sayChange(sweep, await goneFrom(sweep)), complained: false };
  } catch (error) {
    return complain(sweep, error);
  }
}

function complain({ seams, memory }: GoneSweep, error: unknown): GoneMemory {
  if (!memory.complained) seams.say(`units-gone: what became of this host's failed units could not be read: ${messageOf(error)}`);
  return { ...memory, complained: true };
}

/** The units that failed in the range `sweep` reads and that systemd does not know now, each with its newest failure, by name. THROWS when either read fails. */
async function goneFrom(sweep: GoneSweep): Promise<GoneUnit[]> {
  const failed = newestFailures(await sweep.failures(sweep.at - FAILED_AGE_MS));
  if (failed.size === 0) return [];
  const gone = new Set(await unknownTo(sweep.seams, failed.keys().toArray()));
  const failures = [...failed].filter(([unit]) => gone.has(unit)).map(([unit, failedAt]) => ({ unit, failedAt }));
  return failures.toSorted((one, other) => compareCodeUnits(one.unit, other.unit));
}

/** The newest failure of each unit the journal's `entries` name. THROWS for an entry that is not JSON. */
function newestFailures(entries: string): Map<string, number> {
  const newest = new Map<string, number>();
  for (const { unit, time } of failuresIn(entries)) newest.set(unit, Math.max(time, newest.get(unit) ?? 0));
  return newest;
}

const failuresIn = (entries: string): Failure[] => entries.split("\n").filter((line) => line !== "").flatMap(failureOf);

/** The unit and time of one journal entry's `line`, or nothing when it names no unit. */
function failureOf(line: string): Failure[] {
  const { USER_UNIT: unit, __REALTIME_TIMESTAMP: time } = JSON.parse(line) as Record<string, unknown>;
  return typeof unit === "string" && isName(unit) ? [{ unit, time: Number(time) }] : [];
}

/** Those of `names` that `systemctl` answers as not found and inactive: one it holds as failed, or does not answer for, is not among them. */
async function unknownTo({ systemctl }: UnitsDownSeams, names: readonly string[]): Promise<string[]> {
  const { status, stdout, stderr } = await systemctl(["--user", "show", "--property=Id,LoadState,ActiveState", "--", ...names]);
  if (status !== 0) throw new Error(`systemctl show exited ${status}: ${stderr.trim()}`);
  const answered = goneNames(stdout);
  return names.filter((name) => answered.has(`Id=${name}`));
}

/** The lines of each block of `shown`, what `systemctl show` printed, whose unit is gone. */
function goneNames(shown: string): ReadonlySet<string> {
  const blocks = shown.split(/\n\n+/).map((block) => new Set(block.split("\n")));
  return new Set(blocks.filter(isGone).flatMap((lines) => [...lines]));
}

const isGone = (lines: ReadonlySet<string>): boolean => lines.has("LoadState=not-found") && lines.has("ActiveState=inactive");

/**
 * Write the lines of `gone` when it differs, in its units or in when one last failed, from what was last written, and answer what is written now. An empty list is written too: it ends an earlier one.
 * @param sweep the look
 * @param sweep.seams what says the lines
 * @param sweep.memory what holds what was last written
 * @param sweep.at the time the lines carry
 * @param gone the units that are gone
 */
function sayChange({ seams, memory, at }: GoneSweep, gone: readonly GoneUnit[]): string {
  const said = JSON.stringify(gone);
  if (said === memory.written) return said;
  const lines = goneLinesFor(at, gone.map(({ unit }) => unit));
  for (const line of lines) seams.say(line);
  return said;
}

/**
 * The lines that say `units` were gone at `at`: one, or more when their names are too long for one. PURE.
 * @param at when the host was looked at, in ms
 * @param units the units' names
 */
export function goneLinesFor(at: number, units: readonly string[]): string[] {
  return partsOf(units).map((part) => levelLine(`${GONE_START}${JSON.stringify({ at, units: part })}`, "info"));
}

/** `units` in lists whose names each fit on one line; one empty list for none. */
function partsOf(units: readonly string[]): string[][] {
  const parts: string[][] = [[]];
  let length = 0;
  for (const unit of units) length = addTo(parts, length, unit);
  return parts;
}

/** Put `unit` in the last of `parts`, or in a new one when its names' `length` has no room left, and answer the last one's length then. */
function addTo(parts: string[][], length: number, unit: string): number {
  const size = JSON.stringify(unit).length + 1;
  const isFull = length + size > NAMES_PER_LINE;
  if (isFull) parts.push([]);
  present(parts.at(-1), "the last list of names").push(unit);
  return isFull ? size : length + size;
}

/**
 * Each unit that the `lines` of the store say is gone from its host, with when it was. A host's newest line says which look counts; when that line is not valid, none of its units is gone. PURE.
 * @param lines the `units gone:` lines, of any hosts
 */
export function goneUnitsOf(lines: readonly HostLine[]): UnitAt[] {
  const byHost = Map.groupBy(lines, ({ host }) => host);
  return [...byHost].flatMap(([host, ofHost]) => goneOfHost(host, ofHost));
}

function goneOfHost(host: string, lines: readonly HostLine[]): UnitAt[] {
  const said = lines.toSorted((one, other) => other.at - one.at).map(({ message }) => goneSaidIn(message));
  const at = said[0]?.at;
  if (at === undefined) return [];
  return said.flatMap((each) => (each?.at === at ? each.units.map((unit) => ({ host, unit, at })) : []));
}

/** What `message` says, or null when it is not a valid line: every name of it is compared with an alert's. PURE. */
function goneSaidIn(message: string): GoneSaid | null {
  try {
    return saidIn(message);
  } catch {
    return null;
  }
}

/** As {@link goneSaidIn}, but THROWS for a `message` whose list is not JSON. */
function saidIn(message: string): GoneSaid | null {
  const start = message.indexOf(GONE_START);
  if (start === -1) return null;
  const said: unknown = JSON.parse(message.slice(start + GONE_START.length).replace(/ level=\w+$/, ""));
  return isSaid(said) ? said : null;
}

function isSaid(value: unknown): value is GoneSaid {
  if (typeof value !== "object" || value === null) return false;
  const { at, units } = value as Record<string, unknown>;
  return Number.isSafeInteger(at) && Array.isArray(units) && units.every((unit) => typeof unit === "string" && isName(unit));
}
