/** Takes a chunk of output, text or bytes, into a process's log. */
export type OutputAppend = (chunk: string | Uint8Array) => void;
