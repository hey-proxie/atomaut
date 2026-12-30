import type { MergeFlow } from "../../../../src/plugins/contracts/code-host/merge-queue.types.ts";

/** A merge flow of a pull request's repository: whether it is private and holds the merge bot, and whether the pull request's head does. */
export type PullMergeBotFlow = Pick<MergeFlow, "private" | "mergeBot"> & { headBot?: boolean };

/** The head's answer to the merge bot's file: the object GitHub found there, if any. */
export type HeadBotReply = { headBot?: unknown };
