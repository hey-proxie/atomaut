/** What one run of `atomaut mcp` printed and how it ended. */
export type McpOutcome = Readonly<{ code: number | null; stdout: string; stderr: string }>;

/** One reply line of the server: the request's id and its result. */
export type McpReply = { id: number; result: Record<string, unknown> };

/** The name the server gives itself in its `initialize` reply. */
export type ServerInfo = { name: string };

/** A tool in the `tools/list` reply, by its name. */
export type NamedTool = { name: string };

/** A text block of a tool's answer. */
export type TextBlock = { text: string };
