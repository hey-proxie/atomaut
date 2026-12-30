import type * as fsModule from "node:fs";
import type * as moduleModule from "node:module";
import type * as pathModule from "node:path";
import type * as utilModule from "node:util";

/** What a child that ran the suite's setup says: its run root, the base it published, and the base left after the teardown. */
export type SuiteRunRead = [string, string, string | null];

/** What the installed preload exports, for its tests. */
export type Preload = Readonly<{
  install: (target: unknown, options: InstallOptions) => void;
  movedPrefix: (prefix: unknown, environment: Environment) => string | null;
  roomRefusal: (folder: string, reads: RoomReads) => string | null;
}>;

/** What `preload/folder-plan.ts` exports: the decision between memory and the drive. */
export type FolderPlan = Readonly<{
  folderNamed: (environment: Environment, name: string) => string;
  liveReads: RoomReads;
  movedFor: (place: Place, prefix: unknown) => string | null;
  movedPrefix: (prefix: unknown, environment: Environment) => string | null;
  roomRefusal: (folder: string, reads: RoomReads) => string | null;
}>;

/** What `preload/links.ts` exports: the link under TMPDIR of a folder in memory. */
export type Links = Readonly<{
  asPromised: (links: LinkCalls) => LinkCalls["promises"];
  failureOf: (act: ActLater) => Promise<Error | null>;
  linkedLater: (environment: Environment, calls: LinkCalls["promises"], made: unknown) => Promise<unknown>;
  linkedNow: (place: Place, made: unknown) => unknown;
}>;

/** What the preload reads of the memory folder and the host before it makes a folder. */
export type RoomReads = Readonly<{ isFolder: (folder: string) => boolean; freeShare: (folder: string) => number; availableBytes: () => number; isFull: (folder: string) => boolean }>;

/** The functions of node:fs that make and remove the link under TMPDIR, and remove an empty memory folder. */
export type LinkCalls = Readonly<{
  symlinkSync: (to: string, at: string) => void;
  symlink: (to: string, at: string, done: (error: Error | null) => void) => void;
  rmdirSync: (folder: string) => void;
  rmdir: (folder: string, done: (error: Error | null) => void) => void;
  unlinkSync: (at: string) => void;
  promises: Readonly<{ symlink: (to: string, at: string) => Promise<void>; rmdir: (folder: string) => Promise<void>; unlink: (at: string) => Promise<void> }>;
}>;

/** Node's `util`, as the preload requires it. */
export type Utility = typeof utilModule;

/** One call that may throw, and one that may reject. */
export type Act = () => void;
export type ActLater = () => Promise<unknown>;

/** What a callback form calls once its link is made, or cannot be. */
export type MadeAnswers = Readonly<{ onLinked: () => void; onFailed: (error: Error) => void }>;

/** A link to make: the folder in memory, and the link's own path under TMPDIR. */
export type Link = Readonly<{ to: string; at: string }>;

/** What a disposable form of mkdtemp answers. */
export type Disposable = { path: unknown; remove: () => void | Promise<void> };

/** What the wrapped forms answered for one stand-in answer, and what was said. */
export type Answered = { answered: unknown[]; said: string[] };

/** What a stand-in disposable form answers, once wrapped. */
export type DisposableFolder = Disposable & { [Symbol.dispose]: () => void; [Symbol.asyncDispose]: () => Promise<void> };

/** A stand-in `fs`'s settings: the prefix whose folders fail, what the preload reads of the host, and what it links with. */
export type StandInGiven = Readonly<{ failing?: string; reads?: RoomReads; links?: LinkCalls }>;

/** The callback of the callback form of mkdtemp. */
export type MadeCallback = (error: Error | null, path?: string) => void;

/** What a stand-in mkdtemp answers, or throws. */
export type MakeNow = () => string;

/** A session's variables, as the preload reads them. */
export type Environment = Record<string, string | undefined>;

/** Node's `fs`, `path` and `module`, as the preload requires them. */
export type Fs = typeof fsModule;
export type NodePath = typeof pathModule;
export type ModuleApi = typeof moduleModule;

/** What `install` is given: the session's variables, what is read of the host, what links, and where the sentence goes. */
export type InstallOptions = Readonly<{ environment: Environment; reads?: RoomReads; links?: LinkCalls; say: (line: string) => void }>;

/** What a wrapper is given: the session's variables, the host's reads and where a fall back is said. */
export type Place = Readonly<{ environment: Environment; reads: RoomReads; links: LinkCalls; fellBack: (prefix: unknown, reason: string) => void }>;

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
