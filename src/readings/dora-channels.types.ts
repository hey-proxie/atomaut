import type { PromotionRecords, Release, Repository } from "../dora/index.types.ts";

/** The options of one measurement: the repository measured (the declared widgets by default), and the extra fakes beside its promotions. */
export type MeasureOptions = { repository?: Repository; releases?: Release[]; calls?: string[] };

/** What the fake readers are built from: the releases listed, the promotions read and the calls recorded. */
export type ReaderOptions = { releases?: Release[]; promotions?: PromotionRecords | Error | (() => null); calls?: string[] };
