/** One entry of a memory folder and the bytes it holds. */
export type EntrySize = Readonly<{ name: string; bytes: number }>;

/** What the limits read sizes and say lines through. */
export type LimitSeams = Readonly<{ bytesUnder: (path: string) => Promise<number>; say: (line: string) => void }>;
