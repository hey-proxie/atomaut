import type { liveClaudeSessions } from "./session-model-reading.ts";
import type { DeclaredModelEntry } from "./session-and-seat-drift.types.ts";

/** Runs herdr with the arguments given and returns its output. */
export type HerdrRunner = (commandArguments: string[]) => string;

/** A live Claude session herdr lists: its name, its working directory and its session id. */
export type LiveClaudeSession = { name: string; cwd: string; sessionId: string; };

/** The model one session last answered with, read from its transcript: `null` when no model could be read. */
export type SessionModelReading = { name: string; path: string; model: string | null; };

/** The seams of the session model reads: the live sessions, the projects directory, the transcript reader, and the declarations the expectation is read with. */
export type SessionModelDependencies = { sessions?: ReturnType<typeof liveClaudeSessions>; projectsDir?: string; tail?: (path: string) => string; declared?: Record<string, DeclaredModelEntry>; rowLabels?: (row: number) => readonly string[] | null; seatModels?: () => Readonly<Record<string, string>> | null;
  /** The keys of the trackers beyond the first that the project declares: the only keys a `worker-<key>-<n>` can carry. Defaults to the declaration's own, {@link readTrackerKeys}. */
  trackerKeys?: () => readonly string[]; };
