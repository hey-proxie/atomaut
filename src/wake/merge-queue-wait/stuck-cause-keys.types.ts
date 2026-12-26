/** What a cause key's subject names: the repository key (empty for the primary's own row), the number, and the sha of a trunk red. */
export type StuckSubject = { repoKey: string; number: number | null; sha8: string | null; };

/** Gives why a session cannot answer now, or `null` when it can. */
export type UnavailableReader = (label: string) => string | null;

/** What the escalation needs from outside: write a comment, and read the session's state. Injected so a test reaches neither `gh` nor herdr. */
export type Asker = { post: (row: number, body: string) => void, stateOf: (session: string) => string, now: () => number };
