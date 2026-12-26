/** What one item of a list does, and resolves when it has finished. */
export type EachCaseAct<T> = (item: T) => Promise<void>;
