/** The options of a git ref check: the exit status that means the ref is absent, and what is asked about. */
export type RefExistsOptions = { absentStatus: number; what: string; };

/** An exit status a failed command carries, when it carries one. */
export type ExitStatusCarrier = { status?: unknown };
