/** A changed file of a commit; `previous_filename` is set when the file was renamed. */
export type File = { filename: string; previous_filename?: string };

/** The history one repository is read from: its commits, its releases, and the npm registry's publish times. */
export type World = { commits: { sha: string; at: string; files: File[]; body?: string | null; pr?: number; parents?: number }[]; releases?: { tag: string; at: string }[]; time?: Record<string, string>; registryStatus?: string };

/** Whether the first commit of a long tail is a shipped change. */
export type CommitsOptions = { shippedFirst: boolean };

/** The reader of the release facts a tick is handed, or none. */
export type ReleaseReader = () => unknown;

/** An order the org-health tick offers, named by its subject. */
export type SubjectOrder = { subject: string };
