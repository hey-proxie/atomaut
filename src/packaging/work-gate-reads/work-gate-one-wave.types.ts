/** One call the gate asks its code host, with the repository it names. */
/** The request a tracker's list read is handed, with the run it goes through. */
export type RowsRequest = { label?: string; run: (commandArguments: string[]) => string };
/** The rows reads of the code host, each taking the request a tracker's list is asked with. */
export type RowsReaders = Record<string, (request: RowsRequest) => unknown>;
