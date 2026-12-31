import type { HandReview } from "../pool-reviewers/pool-review-by-hand.types.ts";
import type { FollowedLine } from "./words.types.ts";

/** What the pool offers the route: the start, the end and the list. */
export type Following = Readonly<{ start: (url: string) => Promise<HandReview>; stop: (url: string) => HandReview; list: () => readonly FollowedLine[] }>;

/** Something a test does while it listens to the board log. */
export type Act = () => Promise<unknown>;
