/** One recorded call of a tool that may search, and where it was recorded. */
export type RecordedCall = Readonly<{ id: string; run: string; tool: string; input: Record<string, unknown>; cwd?: string }>;

/** The calls one replay judges. */
export type Replayed = readonly RecordedCall[];

/** A line of a Claude Code session file, as far as the replay reads it. */
export type SessionLine = Readonly<{ timestamp?: string; cwd?: string; message?: { content?: unknown } }>;

/** A block of a message's content that calls a tool. */
export type ToolUseBlock = Readonly<{ type?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
