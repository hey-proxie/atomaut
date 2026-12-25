import type { RefreshDependencies } from "./refresh.types.ts";

/** Whether the board has been told to stop, and the wait for its signal to be taken. */
export type BoardStop = Readonly<{ isStopping: () => boolean; settle: () => Promise<unknown> }>;

/** Where a line of the sweep goes. */
export type LineSink = (line: string) => void;

/** Where a clone's line goes, by repository: `null` forgets the clone's last line. */
export type OnceLineSink = (repository: string, line: string | null) => void;

/** What the sweep acts on: the `clones` by repository, `refresh` (how a refresh reaches git, pnpm, the registry and the host's projects), `projectCheckouts` (the pass that moves each project's checkout, HEY-247), and `say`, where a line goes. */
export type CloneInstallDependencies = Readonly<{ clones: () => Readonly<Record<string, string>>; refresh?: RefreshDependencies; projectCheckouts?: () => Promise<void>; say?: LineSink } & Partial<BoardStop>>;

/** One pass of the sweep: it settles when every clone has been gone through. */
export type CloneInstallSweep = () => Promise<void>;

/** What one clone's refresh needs: its repository's name, its clone's folder, the refresh seams and the board's stop. */
export type CloneRefreshInput = Readonly<{ repo: string; clone: string; refresh: RefreshDependencies; stop: BoardStop }>;

/** A failure as the sweep reads it: a child process that a signal ended has a string `signal`. */
export type ChildFailure = Readonly<{ signal?: unknown }>;

/** A sweep the board schedules: the `run` it is given and its interval in milliseconds. */
export type ScheduledSweep = Readonly<{ run: () => void; ms: number }>;

/** The exit status and the output of an install. */
export type InstallRun = Readonly<{ status: number | null; output: string }>;

/** Puts stderr back as it was, after a test sent what was written to it into a list. */
export type StderrRestore = () => void;
