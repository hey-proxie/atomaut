/** What a pause is written with: whether its flag is on, and the text of a record that replaces the pause. */
export type PauseOptions = { flag?: boolean; record?: string };

/** A piece of work with no argument, which gives back what it made. */
export type Thunk<T> = () => T;
