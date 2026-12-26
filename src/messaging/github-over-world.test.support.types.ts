import type { FakeRowsWorld } from "../plugins/fakes/code-host-rows.ts";

/** REST documents seeded by exact path; an `Error` value is a read GitHub refuses for that path. */
export type RestDocuments = Record<string, unknown>;

/** Fills the rest of the fake code host's world before a test reads it. */
export type WorldSeed = (world: FakeRowsWorld) => void;
