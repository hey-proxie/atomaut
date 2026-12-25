// @ts-check
import type { DatabaseSync } from "node:sqlite";

/** Where the runs are: the board's state directory, and where the move is said. */
export type RunsPlace = Readonly<{ stateDir: string; log: (line: string) => void }>;

/** A row of the runs' table: the start of the run, and the run's record as text. */
export type StoredRunRow = { at: number; value: string };

/** Work over the board's database at `path`, given the database and that path. */
export type RunsWork<T> = (database: DatabaseSync, path: string) => T;

/** Work over the board's database, given only the database. */
export type BoardWork<T> = (database: DatabaseSync) => T;

/** A test's place: its state directory and database path, with the lines said there. */
export type RunsTestPlace = RunsPlace & { lines: string[]; path: string };
