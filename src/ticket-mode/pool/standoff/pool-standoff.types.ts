import type { Reply } from "../../../plugins/contracts/code-host/review.types.ts";
import type { Verdict } from "../../../review/review-verdict.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { Decided } from "../../queue/queue-standoff.types.ts";
import type { Look } from "../../reviewer-port/reviewer-memory-file.types.ts";
import type { ReviewerPort, ReviewState } from "../../reviewer-port/reviewer-port.ts";
import type { PoolContext } from "../pool-context.ts";

/** A re-review of `url` at `head` that began at `since`. */
export type ReReview = Readonly<{ url: string; head: string; since: number }>;

/** What `recordRefusedRereview` asks of the pool's sweep: the worker's replies since the block, or null when they could not be read, where to keep a refused ask, and where to mark a refusal that stands over a block at an earlier commit. */
export type RefusalSeams = Readonly<{
  repliesSince: (since: number) => Promise<readonly Reply[] | null>;
  keepAsk: (verdict: string) => void;
  markRefusedOver: (commit: string) => void;
}>;

/** A block the door refused a second verdict over: the review, and `over`, its commit when that is not the head (HEY-250). */
export type RefusedBlock = Readonly<{ at: number; over?: string }>;

/** A refused verdict file's text and the verdict it carries. */
export type RefusedVerdict = { text: string; verdict: Verdict };

/** The arguments of a refused re-review's recording: the pull request, the review state of its head, and the seams the sweep gives. */
export type RefusalGiven = { url: string; state: ReviewState; seams: RefusalSeams };

/** The context and reviewer a refused block is read with. */
export type RefusedBlockGiven = Readonly<{ context: PoolContext; reviewer: ReviewerPort }>;

/** A re-review of a blocked head that was looked at, with what the sweep knows of it. */
export type Pending = Readonly<{ context: PoolContext; reviewer: ReviewerPort; url: string; state: ReviewState; block: RefusedBlock; look: Look; seams: RefusalSeams }>;

/** The refused verdict of a re-review that is to be recorded, with the run that holds the pull request and the re-review's replies. */
export type Found = Readonly<{ refused: Readonly<RefusedVerdict>; held: Entry | undefined; began: ReReview; said: readonly Reply[] }>;

/** What settling a stand-off round decided: the decision it took and whether the ticket's Decisions hold it now, or the words that hand the run to a person because it could not be taken. */
export type StandoffSettled = Readonly<{ decided: Decided } | { refused: string }>;

/** Whether a pull request's URL is the one asked for, as the run's pull requests name it. */
export type SameHeld = (held: string) => boolean;

/** Attaches the amended plan of a planner round, answering null once it is attached, or the words that refuse it. */
export type AttachAmended = () => Promise<string | null>;
