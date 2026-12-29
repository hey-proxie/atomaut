import type { ReviewState } from "../../plugins/contracts/code-host/review.types.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Hold, ReviewHold } from "./decide.types.ts";

/** One review of a pull request, as the code host reports it. */
export type Review = ReviewState["reviews"][number];

/** What a merge that a review had held back is told with: the pull request, the block that stood against it, the commit it merged as, and when. */
export type MergedSignalArguments = Readonly<{ url: string; block: ReviewHold; commit: string; now: number }>;

/** What a refused removal's item is made of: the board, the items listed before, the pull request, its hold, and the review that holds it. */
export type RefusedSignalArguments = Readonly<{ context: PoolContext; last: readonly BoardSignal[]; url: string; hold: Hold; review: ReviewHold }>;
