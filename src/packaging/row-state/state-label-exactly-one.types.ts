/** The options of a board fixture: its state, and whether its labels are dropped from the adds. */
export type BoardOptions = { state?: "OPEN" | "CLOSED"; dropAdds?: boolean; };

/** A call that takes no argument and returns the value it was made for. */
export type Thunk<T> = () => T;

/** Puts back what a test replaced, when the test is over. */
export type Restore = () => void;

/** A row as the state-label check reads it, with only its number kept. */
export type NumberedRow = { number: number; };
