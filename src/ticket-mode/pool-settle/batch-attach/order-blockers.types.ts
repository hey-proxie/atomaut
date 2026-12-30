/** The adder of a blocking entry, which is told the keys it waits after. */
export type BlockingAdder = (key: string, after: readonly string[]) => Promise<unknown>;
