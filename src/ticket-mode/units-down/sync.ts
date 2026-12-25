/**
 * The items of failed units, once for each tracker refresh (HEY-330): this host's own, and, where the board reads the log store, the other hosts'. Items come from state and not from counted failures, so a
 * unit that gave up stays listed. A read that fails keeps what the board last listed.
 * @module
 */
import { loadSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { messageOf } from "../pool/pool-state.ts";
import { downItem, downTarget, lastLineOf } from "./items.ts";
import type { DownUnit, LastLine } from "./items.ts";
import { unitsDownLine, unitsDownOf } from "./line.ts";
import { failedUnits, holderOf } from "./own-host.ts";
import type { OwnUnit, UnitsDownSeams } from "./own-host.ts";
import { hostLines, storedLine } from "./store.ts";
import type { HostLine } from "./store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
export type { UnitsDownSeams } from "./own-host.ts";


/** How often the line is written again, and the port's holder looked up again. */
export const AGAIN_MS = 600_000;
/** How old a host's line may be before its items say when it was written. */
export const SILENT_MS = 1_800_000;

type Board = Pick<PoolContext, "settings" | "now" | "deps">;

type Held = Pick<DownUnit, "port" | "holder" | "pid">;

/** What a board remembers between refreshes; a restart forgets it, and reads all again. */
type Memory = {
  written?: Readonly<{ line: string; at: number }>;
  holders: Map<string, Readonly<{ held: Held; at: number }>>;
  lines: Map<string, LastLine>;
  logged: Set<string>;
};

/** A board, the machine it reads and what it remembers. */
type Sweep = Readonly<{ ctx: Board; seams: UnitsDownSeams; memory: Memory }>;

const memories = new WeakMap<Board, Memory>();

/**
 * The items of the failed units, this host's and, with a `logs` store, the others'. None for a board with no seams.
 * @param ctx the board
 * @param logs the log store's address, or null
 */
export async function unitItems(ctx: Board, logs: string | null): Promise<BoardSignal[]> {
  const { unitsDown: seams } = ctx.deps;
  if (seams === undefined) return [];
  const sweep = { ctx, seams, memory: memoryOf(ctx) };
  const [own, others] = await Promise.all([ownItems(sweep), logs === null ? [] : otherItems(sweep, logs)]);
  return [...own, ...others];
}

function memoryOf(ctx: Board): Memory {
  const memory = memories.get(ctx) ?? { holders: new Map(), lines: new Map(), logged: new Set<string>() };
  memories.set(ctx, memory);
  return memory;
}

/** The items the board of `ctx` listed last whose `target` starts with `start`. */
const listedBefore = ({ ctx }: Sweep, start: string): BoardSignal[] => loadSignals(ctx.settings.stateDir).filter(({ target }) => target?.startsWith(start));

/** This host's items as `sweep` finds them, and the line that tells the other boards of them. */
async function ownItems(sweep: Sweep): Promise<BoardSignal[]> {
  try {
    return await readOwnItems(sweep);
  } catch (error) {
    logOnce(sweep, "own", `units-down: the failed units of this host could not be read: ${messageOf(error)}`);
    return listedBefore(sweep, downTarget(sweep.seams.host));
  }
}

function logOnce({ seams, memory }: Sweep, what: string, line: string): void {
  if (!memory.logged.has(what)) seams.say(line);
  memory.logged.add(what);
}

async function readOwnItems(sweep: Sweep): Promise<BoardSignal[]> {
  const { seams, memory } = sweep;
  const found = await failedUnits(seams);
  memory.logged.delete("own");
  const units = found.map((own) => ({ own, down: downOf(own, sweep) }));
  writeLine(sweep, units.map(({ down }) => down));
  return Promise.all(units.map(async ({ own, down }) => downItem({ host: seams.host, down, last: await ownLine(own, sweep) })));
}

/** `own` as it is listed and sent, the port's holder looked up through `seams` when the item is new in `memory` and then at most every {@link AGAIN_MS} of `ctx`'s clock. */
function downOf(own: OwnUnit, { ctx, seams, memory }: Sweep): DownUnit {
  const { unit, since, timer } = own;
  const id = `${unit} ${since}`;
  const last = memory.holders.get(id);
  const kept = last !== undefined && ctx.now() - last.at < AGAIN_MS ? last : { held: holderOf(own, seams), at: ctx.now() };
  memory.holders.set(id, kept);
  return { unit, since, ...(timer === undefined ? {} : { timer }), ...kept.held };
}

/** Say `units` through `seams` in the board's log at the first refresh, at each change from what `memory` holds and every {@link AGAIN_MS} of `ctx`'s clock. */
function writeLine({ ctx, seams, memory }: Sweep, units: readonly DownUnit[]): void {
  const line = unitsDownLine(units);
  const { written } = memory;
  if (written?.line === line && ctx.now() - written.at < AGAIN_MS) return;
  Object.assign(memory, { written: { line, at: ctx.now() } });
  seams.say(line);
}

const ownLine = ({ unit, since }: OwnUnit, { seams, memory }: Sweep): Promise<LastLine> =>
  rememberedLine(memory, `${seams.host} ${unit} ${since}`, () => seams.journal(unit));

/** The last line `memory` has under `id`, else what `read` gives: once for each failure, and again while it cannot be read. */
async function rememberedLine(memory: Memory, id: string, read: () => Promise<string>): Promise<LastLine> {
  try {
    return memory.lines.get(id) ?? await readLine(memory, id, read);
  } catch {
    return "unread";
  }
}

async function readLine(memory: Memory, id: string, read: () => Promise<string>): Promise<LastLine> {
  const last = lastLineOf(await read());
  memory.lines.set(id, last);
  return last;
}

/** The items of the other hosts that the store at `logs` has heard from, as `sweep` finds them. */
async function otherItems(sweep: Sweep, logs: string): Promise<BoardSignal[]> {
  try {
    return await readOtherItems(sweep, logs);
  } catch (error) {
    logOnce(sweep, "store", `units-down: the other hosts' units could not be read from ${logs}: ${messageOf(error)}`);
    return listedBefore(sweep, downTarget()).filter(({ target }) => !target?.startsWith(downTarget(sweep.seams.host)));
  }
}

async function readOtherItems(sweep: Sweep, logs: string): Promise<BoardSignal[]> {
  const { ctx, seams, memory } = sweep;
  const heard = await hostLines(logs, ctx.now());
  memory.logged.delete("store");
  const others = await Promise.all(heard.filter(({ host }) => host !== seams.host).map((line) => hostItems(sweep, logs, line)));
  return others.flat();
}

/** The items of one host's `line` in the store at `logs`. A line that is not valid leaves that host's last items in `sweep`. */
async function hostItems(sweep: Sweep, logs: string, line: HostLine): Promise<BoardSignal[]> {
  const { host, message } = line;
  const units = unitsDownOf(message);
  if (units === null) {
    logOnce(sweep, `line ${host}`, `units-down: the line of ${host} is not valid, so its last items stand`);
    return listedBefore(sweep, downTarget(host));
  }
  sweep.memory.logged.delete(`line ${host}`);
  return Promise.all(units.map((down) => remoteItem(down, sweep, { ...line, logs })));
}

/** The item of the unit `down` that another host's line lists, its last line kept by `sweep` or read from the store that `heard` names. */
async function remoteItem(down: DownUnit, sweep: Sweep, heard: HostLine & Readonly<{ logs: string }>): Promise<BoardSignal> {
  const { host, at, logs } = heard;
  const { unit, since } = down;
  const last = await rememberedLine(sweep.memory, `${host} ${unit} ${since}`, () => storedLine(logs, { host, unit, since: since ?? at }));
  return downItem({ host, down, last, ...(sweep.ctx.now() - at > SILENT_MS ? { saidAt: at } : {}) });
}
