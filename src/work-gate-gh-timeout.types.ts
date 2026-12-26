/** The body a stub-`gh` test runs while the stub is first on PATH. */
export type StubBody<T> = () => T;

/** A call to `gh` that may throw a refusal. */
export type GhRun = () => unknown;

/** A refusal a `gh` call throws: its error code and its exit status, when it has one. */
export type GhRefusal = { code?: string, status?: number | null };
