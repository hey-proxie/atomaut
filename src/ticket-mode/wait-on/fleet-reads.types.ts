import type { FleetTrial } from "../fleet-trial-waits/index.types.ts";
import type { WaitSeams } from "./wait-read.types.ts";

/** The two reads of the fleet's job service a wait is judged by, and its `trial` commands, which share their limit. */
export type FleetReads = Required<Pick<WaitSeams, "fleetJobStatus" | "fleetLeases">> & { fleetTrial: FleetTrial };

/** One run of the client's read: its text, or the error it threw. */
export type FleetRead = () => Promise<string>;

/** Runs a task once fewer than the limit are running, in the order asked. */
export type InSlot = (task: FleetRead) => Promise<string>;

/** Waits the given number of milliseconds. */
export type Pause = (ms: number) => Promise<void>;

/** Answers a question once: a question already queued gets the same answer. */
export type Asker = (question: string, read: FleetRead) => Promise<string>;

/** A limit on how many tasks run at once: `take` waits for a slot, `handOn` gives it back. */
export type Semaphore = Readonly<{ take: () => Promise<void>; handOn: () => void }>;

/** A function that wakes a task waiting for a slot. */
export type Waiter = () => void;

/** A raw read a test holds open until it answers or refuses it. */
export type OpenRead = { answer: () => void; refuse: (why: string) => void };
