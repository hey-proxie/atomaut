/** What a test runs while it listens to the log. */
export type Act = () => Promise<unknown>;

/** A tool's input schema, as far as its check's id. */
export type InputSchemaWithId = Readonly<{ properties: Readonly<{ id: unknown }> }>;

/** Puts back what a test replaced. */
export type Restore = () => void;

/** The time a test's board reads, which the test moves. */
export type Clock = { now: number };
