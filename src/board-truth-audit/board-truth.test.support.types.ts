import type { FakeRow, FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";

/** The row `held` puts into the fake code host: its tracker world, number, labels and the fields that override its defaults. */
export type HeldRowOptions = { world: FakeRowsWorld; number: number; labels: string[]; over?: Partial<FakeRow> };
