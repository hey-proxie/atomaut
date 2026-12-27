/** Where the memory folders are kept, and the installed preload a session is told to load. */
export type MemoryFolderPlace = Readonly<{ base: string; preload: string }>;

/** What the host is read through: the shared memory's root, the board's user, a filesystem's type and whether a path may be written. */
export type MemoryPlaceSeams = Readonly<{ root: string; uid: number; filesystemType: (path: string) => number; access: (path: string) => void }>;

/** What {@link MemoryFolderPlace} is made from. */
export type MemoryPlaceGiven = Readonly<{ stateDir: string; say: (line: string) => void; seams?: MemoryPlaceSeams }>;
