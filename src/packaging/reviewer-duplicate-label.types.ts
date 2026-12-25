/** One workspace of the multiplexer under a reviewer label: its label, its agent status and its id. */
export type Workspace = { label: string; status: string; id: string };

/** One line the reviewer gate records, as a plain record. */
export type RecordedLine = Record<string, unknown>;

/** The options a test sets on one pass of the reviewer close, beside the workspaces it lists. */
export type PassOverrides = { prState?: string; failing?: string[]; registry?: Record<string, object> };
