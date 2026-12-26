/** Whether a worktree's records forbid removing it: no record was listed, or the count of records, or the reason it is refused. */
export type RecordsVerdict = { refused: false, listed: number; } | { refused: true, reason: string; };

/** The record files of a tree, or the reason the listing cannot be trusted. */
export type Listing = { files: string[]; } | { reason: string; };

/** The worktree and its primary checkout, with the hash each record file is compared by. */
export type Comparison = { worktreePath: string; primaryPath: string; hash: FileHasher; };

/** The sha256 of one file. */
export type FileHasher = (file: string) => string;

/** The record files under a root. */
export type RecordLister = (root: string) => string[];

/** What reads the records of a tree: the hash of a file, and the listing of the record files. */
export type RecordReaders = { hash?: FileHasher; list?: RecordLister; };
