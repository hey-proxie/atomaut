import type { ReviewBrief } from "../../plugins/contracts/reviewer.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { ReviewerPort } from "../reviewer-port/reviewer-port.ts";

/** What a person is told of their ask, when the board did not refuse it. */
export type HandReview = Readonly<{ said: string }>;

/** One ask: the pool, its reviewer, and the pull request's address. `byBoard` marks the board's own restart, and `summoned` is what a lost re-review was told had answered the review (HEY-141). */
export type Ask = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; byBoard?: true; summoned?: ReviewBrief["rereview"] }>;

/** What was asked: a start, or a restart, which has retired a reviewer by the time one is started; a `restart-decision` or `restart-block` one reviews again a head that asks a decision or is blocked. */
export type Asked = "start" | "restart" | "restart-decision" | "restart-block";

/** Whether a look restarts the reviewer. */
export type RestartOption = { restart: boolean };

/** Whether a look may restart the reviewer. */
export type RestartableOption = { restartable: boolean };

/** How the decisions of a pull request changed since the last look. */
export type DecisionsSince = { since: "changed" | "unchanged" | "unknown"; edited: boolean };
