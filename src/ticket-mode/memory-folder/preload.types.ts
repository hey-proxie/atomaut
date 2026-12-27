/** What `preload.cjs` exports, for its tests: it is CommonJS, loaded as it is by any Node. */
export type Preload = Readonly<{
  install: (target: unknown, options: { environment: Record<string, string | undefined>; reads?: RoomReads; say: (line: string) => void }) => void;
  movedPrefix: (prefix: unknown, environment: Record<string, string | undefined>) => string | null;
  roomRefusal: (folder: string, reads: RoomReads) => string | null;
}>;

/** What the preload reads of the memory folder and the host before it makes a folder. */
export type RoomReads = Readonly<{ isFolder: (folder: string) => boolean; freeShare: (folder: string) => number; availableBytes: () => number; isFull: (folder: string) => boolean }>;

/** A stand-in `fs`'s settings: the prefix whose folders fail, and what the preload reads of the host. */
export type StandInGiven = Readonly<{ failing?: string; reads?: RoomReads }>;

/** The callback of the callback form of mkdtemp. */
export type MadeCallback = (error: Error | null, path?: string) => void;

/** What a stand-in mkdtemp answers, or throws. */
export type Make = () => string;
