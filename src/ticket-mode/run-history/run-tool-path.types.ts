import type { poolFixture } from "../pool/pool-fixture.ts";

/** A pool over fakes, as the fixture makes it. */
export type Made = ReturnType<typeof poolFixture>;

/** The words that run the tool: node, and the `bin.ts` it is given. */
export type ToolWords = [node: string, bin: string];
