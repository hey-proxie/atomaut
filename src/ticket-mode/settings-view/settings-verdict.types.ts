/** A parsed JSON object: a file's text as the readers hold it. */
export type Json = Record<string, unknown>;

/** A reader of a file that resolves when it has read it, and rejects when it cannot. */
export type FileRead = () => Promise<void>;
