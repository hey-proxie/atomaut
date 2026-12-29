import type { PromotionRecords, Release, Repository } from "../dora/index.types.ts";

/** The fakes a measurement is given beside its repository: the dist-tags, promotions, calls and releases the readers answer with. */
export type MeasureFakes = { distTags?: Record<string, string> | DistributionTagsRead | ((repository: Repository) => Record<string, string>); promotions?: PromotionRecords; calls?: string[]; releases?: Release[] };

/** How the dist-tags read is refused in a test: an error, or a reader that answers nothing. */
export type DistributionTagsRead = Error | (() => null);
