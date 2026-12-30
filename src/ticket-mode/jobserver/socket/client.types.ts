import type { Message } from "../index.types.ts";

/** A callback that is told why a request waits. */
export type OnReason = (reason: string) => void;

/** Send one request and resolve with its final answer, telling `onWaiting` of one that says it waits. */
export type Send = (request: Message, onWaiting?: (reason: string) => void) => Promise<Message>;

/** The request that is out: what takes its answer, and what gives up on it. */
export type Waiting = Readonly<{ take: (message: Message | null) => void; fail: (why: string) => void }>;

export type Outcome = Readonly<{ done: (message: Message) => void; failed: (error: Error) => void; onWaiting?: (reason: string) => void }>;

export type Taking = Readonly<{ done: (message: Message) => void; fail: (why: string) => void; onWaiting?: (reason: string) => void; timer: NodeJS.Timeout }>;

/** How a connection sends: how long a first answer is waited for, and whose numbers the pids it names are. */
export type Sending = Readonly<{ answerMs: number; numbering: Numbering }>;

/** What a request says of whose numbers its `pid` is. */
export type Numbering = (pid: number) => Message;
