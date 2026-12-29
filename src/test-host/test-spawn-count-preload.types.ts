/** Where this process counts its starts: the file each line is appended to. */
export type State = { into: string };

/** A function that is patched to count its calls: it is called with its own `this` and arguments. */
export type Start = (this: unknown, ...callArguments: unknown[]) => unknown;

/** The callback that is told a call's arguments before the original runs. */
export type Told = (callArguments: unknown[]) => void;

/** The part of `ChildProcess.prototype` that is patched: its asynchronous `spawn`. */
export type SpawningPrototype = { spawn: Start };

/** The part of the options `ChildProcess.prototype.spawn` is called with that is counted: `args` begins with `argv0`. */
export type SpawnedOptions = { file?: unknown; args?: unknown };
