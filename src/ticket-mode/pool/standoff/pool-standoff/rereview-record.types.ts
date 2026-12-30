import type { Reply } from "../../../../plugins/contracts/code-host/review.types.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import type { RefusedVerdict } from "../pool-standoff.types.ts";

/** A re-review of `url` at `head` that began at `since`. */
export type ReReview = Readonly<{ url: string; head: string; since: number }>;

/** The refused verdict of a re-review that is to be recorded, with the run that holds the pull request and the re-review's replies. */
export type Found = Readonly<{ refused: Readonly<RefusedVerdict>; held: Entry | undefined; began: ReReview; said: readonly Reply[] }>;

/** Whether a pull request's URL is the one asked for, as the run's pull requests name it. */
export type SameHeld = (held: string) => boolean;
