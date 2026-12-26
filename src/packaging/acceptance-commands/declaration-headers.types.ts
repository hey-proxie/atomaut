/** A test body that receives the path of the entry it is run against and returns a result. */
export type BoardEntryBody<T> = (entry: string) => T;
