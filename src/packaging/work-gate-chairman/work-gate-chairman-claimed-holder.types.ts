/** The login that added the chairman label to a row, given the row's number. */
export type RowLabeller = (number: number) => string;

/** A test body that runs while stderr is silenced. */
export type SilencedBody = () => void;
