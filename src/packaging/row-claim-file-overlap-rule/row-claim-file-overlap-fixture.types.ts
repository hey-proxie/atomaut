import type { World } from "./row-claim-file-overlap-fixture.ts";

/** The options of one open pull request the fixture world holds. */
export type OpenPullOptions = { world: World; number: number; files: string[]; over?: Record<string, unknown> };
