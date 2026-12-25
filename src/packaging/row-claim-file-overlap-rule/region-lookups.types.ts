import type { World } from "./row-claim-file-overlap-fixture.ts";

/** The options of one row the region-lookup tests open in the fixture world. */
export type OpenRowOptions = { world: World; number: number; labels: string[]; body?: string };
