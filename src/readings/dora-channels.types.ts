import type { UntypedFixture } from "./index.types.ts";

/** The options of one measurement: the repository measured (the declared widgets by default), and the extra fakes beside its promotions. */
export type MeasureOptions = { repository?: UntypedFixture; releases?: unknown[]; calls?: string[] };

/** What the fake readers are built from: the releases listed, the promotions read and the calls recorded. */
export type ReaderOptions = { releases?: unknown[]; promotions?: unknown; calls?: string[] };
