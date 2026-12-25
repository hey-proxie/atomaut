/** One assistant message of a transcript fixture: its time, its id, the tools it calls, and its usage as input, output, cache read and cache write tokens. */
export type MessageInput = { timestamp: string; id: string; tools: string[]; usage: [number, number, number, number]; };
