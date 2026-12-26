/** A folder of the cache that a read is made over: its path, and the inode it had when it was found */
export type FolderRef = Readonly<{ path: string; ino: number }>;
