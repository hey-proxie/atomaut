/** One session of the engine: which script its hook adds, and what else sets a `CLAUDE_ENV_FILE`. */
export type EngineCase = Readonly<{
  /** The path the closing hook adds; none leaves the hook out. */
  script?: string;
  /** A `CLAUDE_ENV_FILE` already in the environment that starts `claude`. */
  inherited?: string;
  /** A `CLAUDE_ENV_FILE` the person's own settings name. */
  persons?: string;
  /** Adds a second SessionStart hook that exports a variable through its own `CLAUDE_ENV_FILE`. */
  hasSessionStartHook?: boolean;
}>;

/** A request body of the Messages API, as far as the stand-in server reads it. */
export type MessagesRequest = Readonly<{ stream?: boolean; messages?: { content: string | { type: string; content?: string | { text?: string }[] }[] }[] }>;

/** The content block of a reply of the stand-in. */
export type ReplyBlock = Readonly<{ type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: object }>;

/** A running stand-in: where it listens, what the command printed, and how it is stopped. */
export type StandIn = Readonly<{ url: string; printed: () => string; close: () => void }>;
