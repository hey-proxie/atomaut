import type { ListenOptions } from "../providers/provider-contract.types.ts";

/** The release a process was started as: its entry path (unresolved) and the resolved root of its own modules. */
export type StartedRelease = Readonly<{ entry: string | undefined; loaded: string }>;

/** What `listenUntilReplaced` is told: the state folder, the clock, and what this process was started as. */
export type Watching = Readonly<{ state: string; now: () => number; started: StartedRelease }>;

/** What a provider may declare about itself to the watch. */
export type WatchedCapabilities = { restartsWhenQuiet?: boolean };

/** Runs a provider's inbound loop with the given options. */
export type ListenLoop = (options: ListenOptions) => Promise<void>;

/** The provider as the watch sees it. */
export type Watched = Readonly<{ capabilities: WatchedCapabilities; listen?: ListenLoop }>;

/** The clock and the liveness test a note is checked against. */
export type NoteCheck = Readonly<{ now: number; alive: (pid: number) => boolean }>;

/** How often a question is asked, and the clock that times it. */
export type AskEvery = Readonly<{ every: number; now: () => number }>;

/** The fields a restart note is written with. */
export type RestartNote = Readonly<{ pid: number; at: number; root: string }>;

/** The fields of a restart note as read back, which may be missing or of another type. */
export type RestartNoteFields = { pid?: unknown; at?: unknown; root?: unknown };

/** An error that may carry a `code`, as the file system raises them. */
export type ErrorWithCode = { code?: unknown };

/** A question answered yes or no, asked again each time it is needed. */
export type BooleanQuestion = () => boolean;
