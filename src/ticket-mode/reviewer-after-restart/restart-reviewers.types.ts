import type { ListedAgent } from "../../agents/herdr-agents.ts";
import type { Review } from "../../plugins/contracts/code-host.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { Restart } from "../pool-resume/owed-runs.types.ts";
import type { HandReview, LostTurnOption } from "../pool-reviewers/pool-review-by-hand.types.ts";
import type { ReviewerPort } from "../reviewer-port/reviewer-port.ts";
/**
 * What the board read of the restart: which it was, and when herdr's service last started (systemd's monotonic clock of this boot, in microseconds), or null when that was never read. `resumedAt` is when the board
 * read a restart whose look an earlier instance did not end, and `settle` takes the owed look off the record.
 */
export type RestartRead = Readonly<{ restart: Restart; herdrStartedAt: string | null; resumedAt?: number | undefined; settle?: (() => void) | undefined }>;

/** What a pass reaches outside the pool's memory: herdr's listing, the two restarts, the one-look-at-a-time hold, the monotonic clock in microseconds and the log. */
export type RestartSeams = Readonly<{
  listing: () => Promise<readonly ListedAgent[] | null>;
  review: (url: string, how: LostTurnOption) => Promise<HandReview>;
  rereview: (url: string, how: LostTurnOption) => Promise<HandReview>;
  oneAtATime: <T>(url: string, look: () => Promise<T>) => Promise<T>;
  monotonicUs: () => number;
  log: (line: string) => void;
}>;

/** One pass over the started reviewers: the pool and its reviewer, the restart, when herdr started (epoch ms, null when unknown) and, for a look made again, when the restart it is owed for was read. */
export type Pass = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; seams: RestartSeams; restart: Restart; herdrStartedMs: number | null; resumedAt: number | undefined }>;

/** What a restart left of a reviewer: with `turnLost` it still reads as working, and was judged lost by when it was started (HEY-550); without, its pane is gone or ended. */
export type LostPane = LostTurnOption;

/** A reviewer the restart left without a pane or a turn: the head it was on, whether it was re-reviewing it, and whether a review is `posted` there, which is the one it was to answer. */
export type Lost = LostPane & Readonly<{ head: string; rereview: boolean; posted: boolean }>;

export type Turn = "working" | "ended" | "gone";

/** A started reviewer as a test sets it up: how it stands (`turn`), when it was started (`at`), what herdr lists for its seat (`listed`) and the reviews on its pull request. */
export type Started = Readonly<{ turn?: Turn; at?: number; listed?: string; reviews?: readonly Review[] }>;

/** A pull request and the head its lost reviewer was started for. */
export type LostPull = Readonly<{ url: string; head: string }>;
