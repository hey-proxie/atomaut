/** One call in a module that reads the store file's lines itself: the module, the line of the call, and the start of its text. */
export type RawStoreRead = { file: string; line: number; text: string; };
