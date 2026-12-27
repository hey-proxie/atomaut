/** How a ledger's text is read: a reader of a path in an encoding, whose result is the text. */
export type ReadText = (path: string, encoding: BufferEncoding) => unknown;
