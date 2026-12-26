import type { Call } from "../board/fake-board.test.support.types.ts";

/** What `arm` answers in a test: the answer's text, whether it is an error, the calls sent and the waits made. */
export type ArmRun = Readonly<{ text: string; isError?: boolean; calls: Call[]; waits: number[] }>;

/** A board that is closed after a test uses it. */
export type Closable = Readonly<{ close: () => Promise<void> }>;

/** The input schema of a tool, read for the arguments it requires. */
export type RequiredSchema = Readonly<{ required: string[] }>;

/** Any tool, read for its input schema. */
export type SchemaCarrier = Readonly<{ inputSchema: unknown }>;

/** A step of a test that answers with a value. */
export type Run<T> = () => Promise<T>;
