import type { TimedRelease } from "./ancestry-history.types.ts";
import type { PromotionRecords, Repository } from "./index.types.ts";

/**
 * How long a version waited between `next` and `latest`: to the promotion when it has one, else to now (`unpromoted`, the one genuinely waiting). A version never
 * promoted that `latest` has moved past is `superseded`: it was never going to be promoted, so it is no wait at any age (#1669). `unknown` when the record cannot say which.
 */
export type Wait = { id: string, state: "promoted" | "unpromoted", minutes: number } | { id: string, state: "superseded" } | { id: string, state: "unknown", why: string };

/** A version whose wait cannot be read, and why. */
export type UnknownWait = Extract<Wait, { state: "unknown"; }>;

/** The two channel readings when neither can be measured, for a reason that is an answer. */
export type UndefinedChannels = { promotionLeadTime: object; qualified: object; reason: null; };

/** The two channel readings of a repository, and the reason they could not be read when they could not. */
export type ChannelBlocks = { promotionLeadTime: object | null; qualified: object | null; reason: string | null; };

/** The inputs of the two channel readings: the repository, its versions in the window, its dist-tags, its records and the window's end. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- readDistributionTags (readings/dora.ts) gives undefined when the tags were not asked for and null when the registry would not say, which channelBlocks answers differently
export type ChannelBlocksOptions = { repository: Repository; versions: TimedRelease[]; tags?: Record<string, string> | null; records: PromotionRecords | null; now: number; };

/** Both channel readings `unknown`, with the reason. */
export type UnreadableChannels = { promotionLeadTime: null; qualified: null; reason: string; };

/** One version's wait, read from its release and the promotion records at a time. */
export type WaitOptions = { release: TimedRelease; records: PromotionRecords; now: number; };
