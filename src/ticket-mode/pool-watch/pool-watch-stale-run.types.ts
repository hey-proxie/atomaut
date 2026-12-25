import type { standoffRun } from "../pool/standoff/pool-standoff-fixture.ts";

/** What a test does to the standoff run while a read of it is answered. */
export type DuringRun = (run: Awaited<ReturnType<typeof standoffRun>>) => void;
