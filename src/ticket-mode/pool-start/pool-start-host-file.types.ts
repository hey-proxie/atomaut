import type { poolFixture } from "../pool/pool-fixture.ts";
/** The work a test does with an empty host environment around it. */
export type EmptyHostWork = () => Promise<void>;

/** A pool made by the fixture for a host-file start test: the one the test starts and reads. */
export type HostFileFixture = ReturnType<typeof poolFixture>;
