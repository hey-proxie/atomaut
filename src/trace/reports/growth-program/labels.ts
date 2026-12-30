/**
 * The names a request's growth is given when it is no single tool's or command's, and the reasons it has none.
 */

/**
 * Why a request has no growth. A negative difference is not a tool's doing, and the request after a rewrite holds the whole window, so neither is 0.
 */
export const NOT_DERIVABLE = ({
  FIRST: "first", AFTER_COMPACTION: "after-compaction", AFTER_CLEAR: "after-clear", SHRANK: "cache-shrank", REWRITTEN: "cache-rewritten",
} as const);

export const START_OF_WINDOW = "(start of window)";

export const PROMPT = "(prompt)";

export const MIXED = "mixed";

/** The by-command labels that are not a command: a request that ran several different commands in parallel, and a command the splitter cannot read. */
export const SEVERAL_COMMANDS = "(several commands)";

export const UNPARSED = "(unparsed)";
