import type { OneShot, OneShotRow, OrderLike, CreateOptions } from "./ceo-one-shot.types.ts";
/** What the spawn path asks of a one-shot run. */
export type OrchestratorOneShot = OneShot;
/** A row's body and its labels, as the one-shot lane reads them. */
export type RowReaderWithLabels = (row: number, key?: string) => { body: string; labels?: readonly string[]; };
/** The options of withOrchestratorOneShot: the flag's reading, and the questions a row must answer to be converted. */
export type WithOrchestratorOneShotOptions<T extends OrderLike> = { enabled?: () => boolean; rowOf?: (order: T) => OneShotRow | null; readRow?: RowReaderWithLabels; rootFiles?: Set<string>; };
/** The questions a row must answer for one order to be converted to a one-shot run. */
export type RowAdmissionSeams<T> = { rowOf?: (order: T) => OneShotRow | null; readRow?: RowReaderWithLabels; rootFiles?: Set<string>; };

/**
 * @param readRow the row's body, one read; THROWS when it cannot (the order is then held: whether its Acceptance reaches the hardware is not known)
 * @param path where the records live; the host's by default, a parameter so a test hands it a temp file
 * @param write the writer of #947 (`lane-stand-in.ts`); a parameter so a test can count its calls
 */
export type OrchestratorOneShotFactory = (options: CreateOptions) => OrchestratorOneShot;
