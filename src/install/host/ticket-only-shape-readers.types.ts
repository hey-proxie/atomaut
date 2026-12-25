/** The body of a Linear request: the GraphQL query it carries. */
export type QueryBody = { query: string };

/** A host file that names the tool's own home: its `tool` path. */
export type ToolPointer = { tool: string };

/** What onboard did about the shim: the shim's path, and whether it was written with the expected text. */
export type ShimOutcome = { shim: string; wrote: boolean };
