import type { ChildRun } from "../lib/stand-ins/canary-run-fixture.ts";
/** What one test file started: its path from the root, how many programs, and how many of each command, most first. */
export type FileSpawns = { file: string; programs: number; commands: [string, number][] };

/** The committed list: each heavy file's measured number of programs, each light unit test file's, and which of the heavy files wait by asking again. */
export type SpawnList = Readonly<{ files: Readonly<Record<string, number>>; light?: Readonly<Record<string, number>>; waits?: readonly string[] }>;

/** The function a setup hands back: it judges the run once it has ended. */
export type Teardown = () => void;

/** A run of a canary file: what the child run did, and the counts it wrote. */
export type CountedRun = ChildRun & { directory: string; counts: () => Record<string, number> };

/** What a counted run is given: the committed list the directory holds, what `ATOMAUT_SPAWN_LIMIT` is set to, and where it is asked to report. */
export type CountedOptions = { listed?: SpawnList; asked?: string; report?: string };
