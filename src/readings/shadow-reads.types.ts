/** The encoding state of one value: the diagnostics so far, and the chain of values being encoded (a cycle is a value met again inside itself). */
export type Walk = { diagnostics: string[], ancestors: object[] };
/** The listing of the records directory: its names, or the reason it could not be listed. */
export type ShadowListing = { names: string[] } | { failure: string };
/** The options of recording one tick: what `decide` was called with, its raw return, and where the record goes. */
export type TapShadowReadsOptions = {
  args: unknown; orders: unknown; tick?: number; stateDir?: string; keep?: number; log?: (line: string) => void;
};
/** The outcome of recording one tick: whether a record was written, its path, and any diagnostic. */
export type TapResult = { recorded: boolean; path?: string; diagnostic?: string; };
/** A tap that did not record: the window was closed, or the write failed, with the diagnostic. */
export type UnrecordedTap = { recorded: false; diagnostic: string; };
/** The inputs of writing an open tick's record and pruning the directory. */
export type RecordOpenTickInput = { directory: string; tick: number; args: unknown; orders: unknown; keep: number; log: (line: string) => void; };
/** The inputs of reporting a tap that failed. */
export type ReportTapFailureInput = { tick: number; stateDirectory: string; cause: unknown; log: (line: string) => void; };
/** The options of pruning: how many of the newest records stay. */
export type PruneShadowReadsOptions = { keep?: number; };
/** What pruning removed, and what it could not. */
export type PruneResult = { removed: string[]; diagnostics: string[]; };
/** The inputs of writing one tick's record. */
export type WriteRecordInput = { directory: string; tick: number; args: unknown; orders: unknown; };
/** The record written for one tick: its path, and what the tap could not encode. */
export type WrittenRecord = { path: string; diagnostics: string[]; };
/** A value turned into what `JSON.stringify` writes, with what it could not write faithfully. */
export type EncodedValue = { encoded: unknown; diagnostics: string[]; };
