import type { SweptPull } from "../../plugins/contracts/code-host-rows-pullwork.types.ts";

/** A row of the recorded lifetime fixture, read for its number alone. */
export type FixturePullRow = SweptPull;

/** A row of the recorded lifetime fixture, with the `_source` that says whether it is recorded or constructed. */
export type ClassifiableRow = { number: number; _source?: unknown; };

/** A row of the recorded lifetime fixture whose `_source` is a string. */
export type SourcedRow = { _source: string };

/** What one `main --close` gave back: its exit code, or the error it threw instead. */
export type CloseAttempt = { code: number | undefined; thrown: unknown; };
