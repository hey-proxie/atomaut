/** The report `host:check --json` prints: whether it was asked, why not if not, and what it found and noted. */
export type HostCheckReport = { asked: boolean; why: string; findings: unknown[]; notes: unknown[] };

/** Makes a new empty folder each time it is called, and answers its path. */
export type NewDirectory = () => string;
