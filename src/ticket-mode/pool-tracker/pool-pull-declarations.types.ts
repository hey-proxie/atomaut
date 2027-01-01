import type { PullDeclared } from "../board-view/pull-requests/pull-declared.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { DescriptionRead } from "./merged-description.types.ts";

/** The body of one merged pull request, with its address. */
export type MergedBody = { url: string; body: string };

/** How a body is read: the description of a merged pull request by its web address, and what is told of a read that was refused. */
export type BodyReads = Readonly<{ context: PoolContext; readDescription: DescriptionRead; onRefusal: (why: string) => void }>;

/** The request to read the body of one merged pull request of a finished run: the run, the address and how a body is read. */
export type BodyRequest = { entry: Entry; url: string; reads: BodyReads };

/** What a run's merged bodies declare, and the keyword the card names a close with. */
export type MergedDeclared = Readonly<{ bodies: PullDeclared; closing: string }>;

/** The run whose merged body was refused: its ticket's key, and the merge what is remembered of the read belongs to. */
export type RefusedRun = Readonly<{ key: string; merge: string }>;
