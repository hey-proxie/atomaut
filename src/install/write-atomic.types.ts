/** One atomic write: the text or bytes to write, and the mode the file ends with. */
export type AtomicWrite = { text: string | Uint8Array; mode: number };
