import type { ChildProcess } from "node:child_process";
import type { Server } from "node:http";

import type { Browser } from "playwright-core";

/** The browser, the board page's process and the stand-in instance one run is checked with. */
export type Running = Readonly<{ browser: Browser; ui: ChildProcess; instance: Server }>;

/** Where the board is: its host file, the stand-in instance's port and the board page's port. */
export type Board = Readonly<{ hostPath: string; port: number; uiPort: number }>;

/** A check of one value: whether the value holds. */
export type Holds<T> = (value: T) => boolean;

/** The board page as it was started: its process and the host file it reads. */
export type StartedBoard = Readonly<{ ui: ChildProcess; hostPath: string }>;

/** Reads the pane a run is on, each time it is asked. */
export type PaneReader = () => string;

/** One answer the stand-in instance gives, read when it is asked. */
export type Answer = () => unknown;
