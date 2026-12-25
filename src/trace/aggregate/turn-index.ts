/** Each turn of a reading placed by what its rows are, and the index of the turns by wake, session, row and transcript that the repeat classes read. */
import type { Tokens, TraceEvent } from "../store.ts";
import { emptyTally, inputSide, withTurn } from "./tallies.ts";
import { subjectsOfEvent, UNATTRIBUTABLE } from "./pull-keys.ts";
import type { Keys } from "./pull-keys.types.ts";
import type { Tally } from "./index.types.ts";

export type TurnsOf = { wake: Map<string, TraceEvent[]>; session: Map<string, TraceEvent[]>; row: Map<number, TraceEvent[]>; };

export type Placed = { turn: TraceEvent; kind: "rowed" | "unplaced" | "unmeasured" | "overhead"; rows?: number[]; };

export function indexes({ events, keys }: { events: TraceEvent[]; keys: Keys; }) {
  const turns = events.filter((event) => event.kind === "turn").sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const placed = turns.map((turn) => ({ turn, ...place(turn, keys) }));
  const byRow: Map<number, Tally> = new Map();
  const turnsOf: { wake: Map<string, TraceEvent[]>; session: Map<string, TraceEvent[]>; row: Map<number, TraceEvent[]>; } = { wake: new Map(), session: new Map(), row: new Map() };
  for (const entry of placed) {
    indexByWakeAndSession(entry.turn, turnsOf);
    if (entry.kind === "rowed") indexByRow(entry, { byRow, turnsOfRow: turnsOf.row });
  }
  return { turns, placed, byRow, turnsOf, firstWindows: firstTurnWindows(turns) };
}

function indexByWakeAndSession(turn: TraceEvent, { wake, session }: TurnsOf) {
  if (turn.wakeId) wake.set(turn.wakeId, [...(wake.get(turn.wakeId) ?? []), turn]);
  session.set(turn.session, [...(session.get(turn.session) ?? []), turn]);
}

function indexByRow({ turn, rows }: { turn: TraceEvent; rows: number[]; }, { byRow, turnsOfRow }: { byRow: Map<number, Tally>; turnsOfRow: Map<number, TraceEvent[]>; }) {
  for (const row of rows) {
    byRow.set(row, withTurn(byRow.get(row) ?? emptyTally(), turn));
    turnsOfRow.set(row, [...(turnsOfRow.get(row) ?? []), turn]);
  }
}

function place(turn: TraceEvent, keys: Keys): { kind: "rowed"; rows: number[]; } | { kind: "unplaced" | "unmeasured" | "overhead"; } {
  const { rows, unresolved } = subjectsOfEvent(turn, keys);
  if (rows.length > 0) return { kind: "rowed", rows };
  if (unresolved) return { kind: "unplaced" };
  return { kind: UNATTRIBUTABLE.test(turn.session) ? "unmeasured" : "overhead" };
}

/**
 * The window of each transcript's first turn, by turn id: its earliest turn in the store that is a main thread's, Claude's own.
 * @param turns the turns, in time order
 */
function firstTurnWindows(turns: TraceEvent[]): Map<string, number> {
  const first: Map<string, TraceEvent> = new Map();
  for (const turn of turns) {
    const isSkippedTurn = !turn.tokens || turn.sidechain === true || turn.harness === "codex";
    if (!isSkippedTurn && turn.transcript && !first.has(turn.transcript)) first.set(turn.transcript, turn);
  }
  return new Map([...first.values()].map((turn) => [turn.id, inputSide((turn.tokens as Tokens))]));
}
