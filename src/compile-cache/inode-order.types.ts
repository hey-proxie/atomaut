/** One entry of a folder as the lister names it: its name, its inode number, and whether it is a directory */
export type ListedEntry = Readonly<{ name: string; ino: number; isDirectory: boolean }>;

/** Lists at most `limit` entries of `folder`, with their inode numbers, without a `stat` of each. THROWS when it cannot */
export type BatchLister = (folder: string, limit: number) => ListedEntry[];

/** The device and inode a folder had */
export type FolderIdentity = Readonly<{ dev: number; ino: number }>;
