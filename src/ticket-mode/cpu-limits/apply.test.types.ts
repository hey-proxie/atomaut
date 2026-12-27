/** Whether a write is refused now, as a test says. */
export type Refusing = () => boolean;

/** The error text that the write to each scope fails with, by scope; a scope not named is written. */
export type Failing = Record<string, string>;

/** Whether the manager says each scope is loaded, by scope. */
export type Loaded = Readonly<Record<string, boolean>>;
