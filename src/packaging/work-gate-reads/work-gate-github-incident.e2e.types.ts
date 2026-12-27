import type { ChildProcess } from "node:child_process";
import type { IncomingMessage, ServerResponse } from "node:http";

/** A status page served by a worker thread, with the address it answers on and the call that stops it. */
export type ServedPage = { url: string, stop: () => void };

/** The page a status fetch reads, and the directory its reading file is written into. */
export type StatusPageCase = { url: string; directory: string };

/** A status page that can be stopped, and the reading file a second fetch must not reuse. */
export type StaleReadingCase = { url: string; stop: () => void; file: string };

/** The state a status fetch settles on, with the incident name and the wall time of the call when they are known. */
export type StatusReading = { state: string, name?: string, wallMs?: number };

/** A status page that holds its first request: `request` resolves with the response the test ends when it chooses. */
export type HeldPage = { url: string; request: Promise<[IncomingMessage, ServerResponse]>; stop: () => void };

/** A held page, the folder the answer goes in, and the processes to kill when the test ends. */
export type HeldCase = { page: HeldPage; directory: string; children: ChildProcess[] };

/** What a test does with a held page, answering what it saw. */
export type HeldCheck<T> = (given: HeldCase) => Promise<T>;

/** Ends the program that started a status child, given that program and its child's pid. */
export type EndStarter = (starter: ChildProcess, childPid: number) => void;
