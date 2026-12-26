import type { PoolContext } from "../pool/pool-context.ts";
import type { SpanInput } from "./checks.types.ts";
import type { SpanRecord } from "./record.ts";

/** What a pool holds of one check between passes: its file, the record as it stands and as last written, and the reason it last said for a failure. */
export type Held = Readonly<{ file: string; record: SpanRecord | null; written: SpanRecord | null; said: string | null }>;

/** What one pass offers: its pool and the reading it made. */
export type Pass = Readonly<{ ctx: PoolContext; input: SpanInput }>;

/** A pool context and the state folder its tickets directory is in, for a test. */
export type TestPool = { ctx: PoolContext; stateDir: string };

/** A piece of work a test runs while the stderr is watched. */
export type Work = () => Promise<void>;

/** The stderr lines taken over while a test runs, and what puts the stream back. */
export type StderrCapture = { lines: string[]; restore: () => void };
