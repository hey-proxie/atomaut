/** One open row as the tick reads it: its labels, its body and its native blocked-by edges. */
export type OpenRow = { number: number, state?: string, body?: string, labels?: (string | { name?: string })[], blockedBy?: { nodes?: { number?: number, state?: string }[] } };

/** `kind` is the closed key and `reason` its printed form, with the thing it names (`BLOCKED_BY #3920`). */
export type IdleFinding = { number: number, reason: string, kind: string };

/** The idle reading: the unoffered findings and the date-held count, a refused read, or null while an engineer holds a row. */
export type IdleRows = { kind: "idle", findings: IdleFinding[], dateHeld: number } | { kind: "unread", why: string } | null;

/** The tick's reads and the gate's shelving, passed to `idleWithOpenRowsReading`. */
export interface IdleReadingInput {
  now: number;
  engineers: readonly string[] | null;
  openRows: OpenRow[] | null;
  shelved?: ReadonlyMap<number, string>;
}

/** The context in which one row's reason is read. */
export interface ReasonContext {
  now: number;
  engineers: ReadonlySet<string>;
  shelved: ReadonlyMap<number, string>;
}

/** The context of a row's declared reason: the reading's context and the row's label names. */
export interface DeclaredReasonContext extends ReasonContext {
  labels: string[];
}

/** The closed kind and the printed reason of one row that is not being built. */
export interface RowReason {
  kind: string;
  reason: string;
}
