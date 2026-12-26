/** The code a test hands `withStubGh`: it runs while the stub `gh` is first on PATH. */
export type StubBody<T> = () => T;

/** A call a test makes, which may throw the refusal of a `gh` that failed or was cut. */
export type ThrowingCall = () => unknown;

/** The refusal `execFileSync` throws for a `gh` that failed or was cut: `code` is `ETIMEDOUT` for a cut. */
export type GhRefusal = { code?: string, status?: number | null };
