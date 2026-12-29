/** Answers the tool version line, or throws, or answers nothing, when it cannot. */
export type ToolVersionReader = () => string;

/** A thrown value, as far as its message is read. */
export type Thrown = { message?: unknown };
