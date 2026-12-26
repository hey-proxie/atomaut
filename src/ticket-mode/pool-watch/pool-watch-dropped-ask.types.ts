import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { Pool } from "../pool/pool.ts";
import type { poolFixture } from "../pool/pool-fixture.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";

/** How the board of a test is made: with `paperwork`, its pull request is held for a missing line rather than sent back with requested changes. */
export type BoardOptions = Readonly<{ paperwork?: boolean }>;

/** A board with one finished run and its open pull request: its clock, code host, fixture and pool. */
export type Board = Readonly<{ clock: { ms: number }; host: ReturnType<typeof createFakeCodeHost>; url: string; outcome: Outcome; fixture: ReturnType<typeof poolFixture>; pool: Pool }>;

/** Which read of a review state, counted from 1, to run `act` after. */
export type AfterRead = Readonly<{ nth: number; act: () => void }>;

/** How many reads of a review state have been made. */
export type ReadCount = () => number;
