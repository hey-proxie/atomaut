/** One commit: the ref it is made on, what it writes and removes, and the commits (by their place in the list, from 1) it starts from and merges. */
export type HistoryCommit = Readonly<{ ref: string; message: string; from?: number; merge?: number; files?: Record<string, string>; remove?: readonly string[] }>;
