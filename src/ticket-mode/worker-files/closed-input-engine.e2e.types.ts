/** One session of the engine: which script its settings name, and what else is in the way. */
export type EngineCase = Readonly<{
  /** The path the settings give as `CLAUDE_ENV_FILE`; none leaves it out. */
  script?: string;
  /** A `CLAUDE_ENV_FILE` already in the environment that starts `claude`. */
  inherited?: string;
  /** Adds a SessionStart hook that exports a variable through its own `CLAUDE_ENV_FILE`. */
  hasSessionStartHook?: boolean;
}>;

/** A request body of the Messages API, as far as the stand-in server reads it. */
export type MessagesRequest = Readonly<{ stream?: boolean; messages?: { content: string | { type: string; content?: string | { text?: string }[] }[] }[] }>;
