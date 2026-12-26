import type { FakeRow, FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";

/** The row `held` puts into the fake code host: its tracker world, number, labels and the fields that override its defaults. */
export type HeldRowOptions = { world: FakeRowsWorld; number: number; labels: string[]; over?: Partial<FakeRow> };

/** A row a test passes the audit, with its labels as the gate's page states them: objects, or names. */
export type RowToHold = { number: number; labels?: (string | { name: string })[] };
