/** What a child that ran the suite's setup says: its run root, the base it published, and the base left after the teardown. */
export type SuiteRunRead = [string, string, string | null];

/** What the installed preload exports, for its tests. */
export type Preload = Readonly<{
  install: (target: unknown, options: { environment: Environment; reads?: RoomReads; say: (line: string) => void }) => void;
  movedPrefix: (prefix: unknown, environment: Environment) => string | null;
  roomRefusal: (folder: string, reads: RoomReads) => string | null;
}>;

/** What the preload reads of the memory folder and the host before it makes a folder. */
export type RoomReads = Readonly<{ isFolder: (folder: string) => boolean; freeShare: (folder: string) => number; availableBytes: () => number; isFull: (folder: string) => boolean }>;

/** A stand-in `fs`'s settings: the prefix whose folders fail, and what the preload reads of the host. */
export type StandInGiven = Readonly<{ failing?: string; reads?: RoomReads }>;

/** The callback of the callback form of mkdtemp. */
export type MadeCallback = (error: Error | null, path?: string) => void;

/** What a stand-in mkdtemp answers, or throws. */
export type MakeNow = () => string;

/** A session's variables, as the preload reads them. */
export type Environment = Record<string, string | undefined>;

/** Node's `fs`, `path` and `module`, as the preload requires them. */
export type Fs = typeof import("node:fs");
export type NodePath = typeof import("node:path");
export type ModuleApi = typeof import("node:module");

/** What `install` is given: the session's variables, what is read of the host, and where the sentence goes. */
export type InstallOptions = Readonly<{ environment: Environment; reads?: RoomReads; say: (line: string) => void }>;

/** What a wrapper is given: the session's variables, the host's reads and where a fall back is said. */
export type Place = Readonly<{ environment: Environment; reads: RoomReads; fellBack: (prefix: unknown, reason: string) => void }>;

/** A form of mkdtemp, or the function put in its place. */
export type Make = (prefix: unknown, ...rest: unknown[]) => unknown;

/** Makes the function that takes a form's place. */
export type Wrapper = (original: Make, place: Place) => Make;

/** How a set of forms is wrapped. */
export type Given = Readonly<{ wrapper: Wrapper; place: Place }>;

/** One call of a wrapped form: what was asked for. */
export type Call = Readonly<{ original: Make; place: Place; prefix: unknown; rest: unknown[] }>;

/** A call whose folder is asked for in memory, at `moved`. */
export type MovedCall = Call & Readonly<{ moved: string }>;

/** The prefix to make in memory, or why the folder stays on the drive, or neither. */
export type Plan = Readonly<{ moved: string | null; reason: string | null }>;
