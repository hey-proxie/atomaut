/** A row another repository holds, with its labels: what the fake code host is seeded with. */
export type HeldRow = { repo: string; labels: string[] };

/** A body run while `console.error` is captured: the body's value and the lines it printed. */
export type CapturedBody<T> = () => T;

/** The value a captured body returned, with the `console.error` lines printed while it ran. */
export type CapturedErrors<T> = { value: T; errors: string[] };
