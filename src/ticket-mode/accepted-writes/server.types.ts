import type { Answer } from "./index.types.ts";

/** The `accepted` mark a repeat's answer carries once its write has ended. */
export type Accepted = { accepted?: { finishedAt: number } };

/** The fault the fake tracker is set to: none, a held answer, a network error, a 503, or an open breaker. */
export type Fault = "none" | "held" | "network" | "503" | "breaker";

/** The fault the fake tracker is in, and the one call whose answer is lost. */
export type FaultState = { fault: Fault; lose: string | null };

/** A comment the fake tracker posted, with when it was posted. */
export type PostedComment = { key: string; body: string; createdAt: string };

/** A ticket the fake tracker filed, with when it was filed. */
export type FiledTicket = { key: string; createdAt: string };

/** Makes the error a call the fake tracker fails with throws. */
export type FailureMaker = () => Error;

/** A tracker method as the test wraps it: its arguments, and the answer it promises. */
export type RemoteMethod<A extends unknown[], T> = (...arguments_: A) => Promise<T>;

/** The options of a search of the tracker. */
export type SearchOptions = Readonly<{ closed?: boolean }>;

/** The body of a queue answer: its entries, each for a ticket. */
export type QueueAnswerBody = { entries: { ticket: { key: string } }[] };

/** Makes a board answer: the status and the body, once it is made. */
export type AnswerOf = () => Promise<Answer>;
