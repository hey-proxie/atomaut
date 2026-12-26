/** A holder the fake host keeps: the command it runs, and the close that ends its shell. */
export type FakeHolder = { command: string; close: (code: number) => void };
