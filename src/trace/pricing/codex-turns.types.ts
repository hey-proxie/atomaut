/** The payload of a fixture record in the shapes Codex writes: every key is optional, since each record kind uses its own. */
export type CodexRecordPayload = { id?: string; cwd?: string; originator?: string; type?: string; turn_id?: string; model?: string; role?: string; content?: { type: string; text: string; }[]; call_id?: string; output?: string; summary?: never[]; thread_id?: string; response_id?: string; usage?: CodexTokenUsage; turn_token_usage?: CodexTokenUsage; info?: { total_token_usage: { input_tokens: number; output_tokens: number; }; }; };

/** The token counts of one Codex usage record. */
export type CodexTokenUsage = { input_tokens: number; cached_input_tokens: number; cache_write_input_tokens: number; output_tokens: number; reasoning_output_tokens: number; total_tokens: number; };

/** The counts one model request is written with: `reasoningTokens` is within the output, and defaults to none. */
export type RequestCounts = { input: number; cached: number; output: number; reasoningTokens?: number; };

/** One fixture record in the shape Codex writes: its ordinal, its type, and its payload. */
export type CodexRecord = { ordinal: number; type: string; payload: CodexRecordPayload };
