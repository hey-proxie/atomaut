/** Any one of the file calls, as a test that wraps them calls it. */
export type FileCall = (...all: unknown[]) => Promise<unknown>;

/** What a test runs ahead of a file call. */
export type BeforeCall = () => unknown;
