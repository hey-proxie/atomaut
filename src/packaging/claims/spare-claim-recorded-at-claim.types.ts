import type { FakeRowsWorld } from "../../plugins/fakes/code-host-rows.ts";

/** One instance's fake world, its registry file, and the close that ends its home. */
export type Fixture = { world: FakeRowsWorld; registry: string; close: () => void };

/** The arguments of one claim: the fixture it runs in, the session that claims, the row, and the command word. */
export type ClaimOptions = { fixture: Fixture; session: string; row: number; command?: string };

/** What the registry holds for one session: the rows it has been given. */
export type RegisteredSession = { rows: number[] };
