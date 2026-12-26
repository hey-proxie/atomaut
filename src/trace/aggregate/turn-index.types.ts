import type { TraceEvent } from "../store.ts";
import type { Tally } from "./index.types.ts";
import type { Keys } from "./pull-keys.types.ts";

/** The turns of a reading by wake, by session and by row, which the repeat classes read. */
export type TurnsOf = { wake: Map<string, TraceEvent[]>; session: Map<string, TraceEvent[]>; row: Map<number, TraceEvent[]>; };

/** A turn with where it is placed: its kind, and the rows it names when it is rowed. */
export type Placed = { turn: TraceEvent; kind: "rowed" | "unplaced" | "unmeasured" | "overhead"; rows?: number[]; };

/** Where one turn is placed: on the rows it names (`rowed`), or on no row. */
export type TurnPlacement = { kind: "rowed"; rows: number[]; } | { kind: "unplaced" | "unmeasured" | "overhead"; };

/** The events and the keys that `indexes` places the turns with. */
export type IndexInput = { events: TraceEvent[]; keys: Keys; };

/** A rowed turn and the rows it names. */
export type RowedTurn = { turn: TraceEvent; rows: number[]; };

/** The tally and the turns of each row, which the row index fills. */
export type RowIndexes = { byRow: Map<number, Tally>; turnsOfRow: Map<number, TraceEvent[]>; };
