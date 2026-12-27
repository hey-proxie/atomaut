import type { ProcInfo } from "./end-left-processes.types.ts";

/** The folders that say which processes are this board's, and how a process's command line is read: its worktree root, the bases of its runs' `TMPDIR`s and memory folders, and the read itself. */
export type BrowserWorld = Readonly<{ root: string; tmpBase: string | undefined; memoryBase: string | undefined; read: (path: string) => string }>;

/** A browser scope to stop: its name, what names it between passes, how many processes it holds, and the run its path names, when one does. */
export type LeftBrowser = Readonly<{ scope: string; key: string; processes: number; run: string | null }>;

/** Says one line of what a pass did or could not do. */
export type LineSink = (line: string) => void;

/** The run a browser belongs to, as its path names it; `run` is null when the path names none. */
export type OwnedBrowser = Readonly<{ run: string | null }>;

/** A made-up board for the browser tests: its processes, their command lines, and which reads fail. */
export type BrowserBoardSetup = Readonly<{ procs: ProcInfo[]; cmdlines?: Record<number, string>; listFails?: boolean; panesFail?: boolean; refuse?: string; gone?: boolean }>;
