/** The tracker the checks are about, and the code repository its pull requests are read from. */
export type AuditScope = { key: string, repo: string, codeRepo: string };

/** A read that gives back a value, run where it is called. */
export type ScopedRead<T> = () => T;

/** The box that holds the tracker scope in force, or null when none is set. */
export type ActiveScopeBox = { current: AuditScope | null };
