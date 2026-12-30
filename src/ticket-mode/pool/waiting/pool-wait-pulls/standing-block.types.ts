import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import type { DeclaredWait } from "../../../review-waits/review-waits.types.ts";
import type { FedTrouble } from "../../../wait-on/index.types.ts";
import type { PoolContext } from "../../pool-context.ts";
import type { Troubles } from "../pool-wait-pulls.types.ts";

/** What a standing block of a run is ended from: the pool, the run, the troubles and what was fed. */
export type StandingBlockGiven = { context: PoolContext; entry: Entry; troubles: Troubles; fed: Record<string, FedTrouble> };

/** A pull request whose review stands, with what the pass read of each of the run's pull requests. */
export type StandingPull = Readonly<{ url: string; reads: Troubles["reads"] }>;

/** A declared wait that would hold off a standing review, with the pull request and the head the review stands on. */
export type DeclaredMove = Readonly<{ url: string; head: string; wait: DeclaredWait }>;

/** A run as it was when a standing review was judged: the run read, and its note. */
export type JudgedRun = Readonly<{ read: Entry; judged: Entry["working"] }>;

/** Whether a run's worker has replied on a pull request, or that the code host could not say. */
export type ReplyAnswer = "replied" | "not-replied" | "unknown";
