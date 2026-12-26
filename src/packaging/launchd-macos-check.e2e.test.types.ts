/** Uses the scratch folder the test made, and may finish later than it starts. */
export type ScratchUse<T> = (scratch: string) => T | Promise<T>;
