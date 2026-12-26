/**
 * The types of `trace-fixture.ts`: the usage record of a transcript message and the inputs of the fixture's writers.
 */

/** The usage record of one API message, as the transcript writes it. */
export type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number; cache_creation: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number; }; };

/** The token counts of one API message, as the fixture is written with them. */
export type UsageCounts = { input: number; output: number; read: number; write1h: number; };

/** One block of an API message: its timestamp, its message id, its model, its usage and the extra fields. */
export type BlockOptions = { timestamp: string; id: string; model: string; tokens: Usage; extra?: object; };

/** The stream a fixture collects the lines of, and the lines it has collected. */
export type CollectedStream = { stream: "log" | "error"; lines: unknown[] };

/** Code that prints to the console while the fixture collects its lines. */
export type PrintAction = () => void;
