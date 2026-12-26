/** The error a failed command-line run throws: its exit status and what it wrote to stderr. */
export type CliFailure = { status?: number; stderr?: string };
