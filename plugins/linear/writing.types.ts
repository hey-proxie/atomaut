/** The settings a worker is given, read for the hooks it runs: each PostToolUse hook, with the tools it is matched on. */
export type HookSettings = { hooks: { PostToolUse: { matcher: string }[] } };
