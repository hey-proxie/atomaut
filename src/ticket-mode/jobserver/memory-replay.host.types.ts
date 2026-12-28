import type { ChildProcess } from "node:child_process";

import type { JobserverClient } from "./index.types.ts";

/** What the watch saw: the memory available at each look, how long each answer of the board took, and the answers that failed. */
export type Seen = Readonly<{ available: number[]; answerMs: number[]; unanswered: string[] }>;

/** A function that ends the stand-ins of the test. */
export type Ending = () => void;

/** A function that stops a watch. */
export type Stopper = () => void;

/** A stand-in process, and the cgroup directory of its scope. */
export type Stand = Readonly<{ child: ChildProcess; directory: string }>;

/** A condition that is waited for until it holds. */
export type Test = () => boolean;

/** What a reading is started on: the client of the jobserver, the slice of its scope, and the stamp that names it. */
export type ReadingOn = Readonly<{ client: JobserverClient; slice: string; stamp: number }>;
