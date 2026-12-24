/** The figures of the merged rows: each row's turns, dollars and wall-clock, the spread over a cut of rows, the tokens a row's turns read through tools, and the claim record of each row. */
import type { TraceEvent } from "../store.ts";
import { allTokens, spread } from "./tallies.ts";
import type { MergedRow, Tally } from "./report-types.ts";

/** The per-row sessions: a spawned worker or reviewer belongs to one row or pull request, so its first turn is a start-up for that row. */
const SPAWNED = /^(worker|reviewer)-/;

type ToolReadSum = { notHeld: number; notDerivable: number; unmeasured: number; heldTurns: number; heldTokens: number; total: number; mixed: number; byTool: Record<"Read" | "Grep" | "Glob", number>; };

export function byRepository(rows: ReturnType<typeof rowFigures>[], held: Parameters<typeof cutFigures>[1]) {
  const repos = [...new Set(rows.map((row) => row.repo))].sort();
  return repos.map((repo) => ({ repo, ...cutFigures(rows.filter((row) => row.repo === repo), held) }));
}

/**
 * One cut of the week's rows (a repository, or one side of a move): the per-row figures, the first-turn size and the tokens read through tools.
 * @param rows the merged rows of the cut, as figures
 * @param lookups the turns of each row and the first-turn window of each transcript
 * @param lookups.turnsOfRow the turns of each row, by row number
 * @param lookups.firstWindows the window of each transcript's first turn, by turn id
 */
export function cutFigures(rows: ReturnType<typeof rowFigures>[], { turnsOfRow, firstWindows }: { turnsOfRow: Map<number, TraceEvent[]>; firstWindows: Map<string, number>; }) {
  const spawnedFirst = rows.flatMap((row) => turnsOfRow.get(row.row) ?? []).filter((turn) => SPAWNED.test(turn.session) && firstWindows.has(turn.id));
  const first = new Map(spawnedFirst.map((turn) => [turn.id, (firstWindows.get(turn.id) as number)]));
  const reads = rows.filter((row) => row.held).map((row) => toolReadOfTurns(turnsOfRow.get(row.row) ?? []));
  return { ...perRowSpread(rows), firstTurn: spread([...first.values()]), toolRead: toolReadFigures(reads) };
}

export function perRowSpread(rows: ReturnType<typeof rowFigures>[]) {
  const held = rows.filter((row) => row.held);
  const priced = held.filter((row) => row.dollars !== null);
  return {
    rows: rows.length, noTurns: rows.length - held.length, noPrice: held.length - priced.length, floors: priced.filter((row) => row.floor).length,
    dollars: spread(priced.map((row) => (row.dollars as number))), tokens: spread(held.map((row) => (row.tokens as number))),
    wallClock: spread(rows.flatMap((row) => (row.wallClockMs === null ? [] : [row.wallClockMs]))), noClaim: rows.filter((row) => row.wallClockMs === null).length,
  };
}

export function rowFigures(merged: MergedRow, { byRow, claims }: { byRow: Map<number, Tally>; claims: Map<number, number>; }) {
  const tally = byRow.get(merged.row);
  const claimedAt = claims.get(merged.row) ?? null;
  const base = { row: merged.row, repo: merged.repo, mergedAt: merged.mergedAt, wallClockMs: claimedAt === null ? null : Math.max(0, merged.mergedAt - claimedAt) };
  if (!tally || tally.turns === 0) return { ...base, held: false, turns: 0, tokens: null, dollars: null, floor: false, unpriced: 0 };
  return { ...base, held: true, turns: tally.turns, tokens: tally.tokens, dollars: tally.priced > 0 ? tally.dollars : null, floor: tally.unpriced > 0, unpriced: tally.unpriced };
}

/**
 * What the turns of one row read through tools. A turn with no field was stored before the reader (`notHeld`), one with a field and no tokens could not be derived (`notDerivable`), and a Codex
 * reviewer's turn is `unmeasured` (its tools are not Claude's): none of the three is in `heldTokens`, the tokens of the turns that do have the figure, which is what a share is of.
 * @param turns the turns of one row
 */
function toolReadOfTurns(turns: TraceEvent[]) {
  const read: ToolReadSum = { notHeld: 0, notDerivable: 0, unmeasured: 0, heldTurns: 0, heldTokens: 0, total: 0, mixed: 0, byTool: { Read: 0, Grep: 0, Glob: 0 } };
  for (const turn of turns) {
    const { toolRead } = turn;
    if (turn.harness === "codex") read.unmeasured += 1;
    else if (toolRead === undefined) read.notHeld += 1;
    else addHeldRead(read, turn, toolRead);
  }
  read.total = read.mixed + read.byTool.Read + read.byTool.Grep + read.byTool.Glob;
  return read;
}

function addHeldRead(accumulator: ToolReadSum, turn: TraceEvent, toolRead: Exclude<TraceEvent["toolRead"], undefined>) {
  accumulator.heldTurns += 1;
  accumulator.heldTokens += turn.tokens ? allTokens(turn.tokens) : 0;
  if (toolRead === null) return;
  if (toolRead.tokens === null) accumulator.notDerivable += 1;
  else if (toolRead.tool === "mixed") accumulator.mixed += toolRead.tokens;
  else accumulator.byTool[toolRead.tool] += toolRead.tokens;
}

/** `rows` are the rows of a cut that have turns. */
function toolReadFigures(rows: ReturnType<typeof toolReadOfTurns>[]) {
  const held = rows.filter((row) => row.heldTurns > 0);
  const sum = (pick: (row: typeof held[number]) => number) => held.reduce((all, row) => all + pick(row), 0);
  const tokens = sum((row) => row.heldTokens);
  return {
    rows: held.length, notHeldRows: rows.length - held.length, floorRows: held.filter((row) => row.notHeld > 0 || row.notDerivable > 0).length, notDerivableTurns: sum((row) => row.notDerivable),
    total: sum((row) => row.total), mixed: sum((row) => row.mixed), byTool: { Read: sum((row) => row.byTool.Read), Grep: sum((row) => row.byTool.Grep), Glob: sum((row) => row.byTool.Glob) },
    share: tokens > 0 ? sum((row) => row.total) / tokens : null, perRow: spread(held.map((row) => row.total)),
  };
}

/**
 * The first claim record of each row: the earliest `claimed` event, in one pass.
 * @param events the store's events
 */
export function claimsOf(events: TraceEvent[]): Map<number, number> {
  const first: Map<number, number> = new Map();
  for (const event of events) {
    if (event.kind === "claimed" && typeof event.row === "number") first.set(event.row, Math.min(first.get(event.row) ?? event.at, event.at));
  }
  return first;
}
