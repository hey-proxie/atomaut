/** A herdr command as a test runs it: its arguments in, the text it prints out. */
export type HerdrRun = (arguments_: string[]) => string;

/** A review status the fake code host holds: its id, what it says and when it was created. */
export type StatusEntry = { id: number; description: string; created: number };
