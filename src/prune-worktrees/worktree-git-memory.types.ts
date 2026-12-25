/** Where a memory tree is added: its path, its branch and the commit it is added at. */
export type TreeAddRequest = { path: string; branch: string | null; at: string; };
/** The branch and commit a memory tree is added with, both optional. */
export type AddTreeOptions = { branch?: string | null; at?: string; };
/** A file in a memory tree and the content written to it. */
export type FileWrite = { file: string; content: string; };

/** Any call with any arguments, answered with anything. */
export type UntypedCall = (...all: unknown[]) => unknown;
