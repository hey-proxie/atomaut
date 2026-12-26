/** A check that runs inside a temporary directory, which is removed once the check returns. */
export type ScratchCheck = (scratch: string) => void;
