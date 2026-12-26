import type { poolFixture } from "../pool/pool-fixture.ts";

/** The fixture a test's board is made over. */
export type SeatFixture = ReturnType<typeof poolFixture>;
