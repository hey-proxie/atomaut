/** Writes a test entry's import line from the relative path to the reader and the reader's bare specifier. */
export type ImportLineWriter = (relative: string, bare: string) => string;

/** The two entries a tool-reach fixture writes: one that imports the reader by its bare specifier, and one that imports it by a relative path. */
export type ToolReachEntries = { viaTool: string; viaRelative: string };
