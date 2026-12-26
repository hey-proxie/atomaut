// @ts-check
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { SeedHost } from "./merge-queue-fixture.types.ts";

/** One reason a round's end is not armed again, as the test lists it: a name, the record the round left, the seed of the host, and what the log says. */
export type UnarmedReason = [string, Partial<QueueHead>, SeedHost, RegExp];

/** A round that ends unarmed, as `assertRoundEndsUnarmed` checks it: what it is, the record it left, the seed of the host and the log line it expects. */
export type UnarmedRoundCase = { what: string; record: Partial<QueueHead>; seed: SeedHost; expected: RegExp };
