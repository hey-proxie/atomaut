import type { Dirent } from "node:fs";

import type { PruneDependencies } from "./index.types.ts";

/** What a sweep starts from: the temp root, the clock, the top-level reading, the queue and the options. */
export type SweepStart = { tmpRoot: string; now: number; topRead: Dirent[] | null; queue: string[]; deps: PruneDependencies; };
