/** A pull request as the waits tests build it: its fields by name. */
export type Pr = Record<string, unknown>;
/** An order the gate decides for a red pull request, as these tests read it. */
export type Order = { cause: string; causeKey: string; session: string };
/** The row a lab pull request closes, which is the only option a lab pull request takes. */
export type LabPrOptions = { row: number };
/** A blocker of a row: the number of the row or pull request it waits on, and its state when it is read. */
export type BlockerNode = { number: number; state?: string };
/** A test body that runs in a temporary directory, which is named for it. */
export type InDirectory<T> = (directory: string) => T;
/** An order that carries the prompt a holder is told, and the release it is sent with. */
export type PromptedOrder = { prompt: string; release?: unknown };
