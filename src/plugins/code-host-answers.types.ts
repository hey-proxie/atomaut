/** A method of a code host, as it is bound to its host. */
export type Method = () => unknown;

/** An answer of a code host as far as it is an object. */
export type AnswerFields = Readonly<Record<string, unknown>>;

/** How one answer of a code host is received. */
export type Present = (answered: unknown) => unknown;

/** How a way of receiving is applied to what an operation answered: at once, or when its promise settles. */
export type Receive = (answered: unknown, present: Present) => unknown;
