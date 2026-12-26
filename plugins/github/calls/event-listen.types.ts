
/** Starts `gh` with its output piped. */
export type ListenSpawn = (file: string, arguments_: readonly string[], environment: NodeJS.ProcessEnv) => ListenedChild;

/** Says whether a wait is over. */
export type ReadyCheck = () => boolean;

/** Stops a listener. */
export type StopListening = () => void;

/** One line of the listener's output, read as JSON: its event type, when it has one. */
export type EventLine = { type?: unknown };

/** What the listener needs of the process it starts. */
export type ListenedChild = Readonly<{
  stdout: NodeJS.ReadableStream;
  stderr: NodeJS.ReadableStream;
  once(event: "error", handler: (error: Error) => void): unknown;
  once(event: "close", handler: (status: number | null) => void): unknown;
  kill(signal: "SIGTERM"): unknown;
}>;

/** What the event listener is built with: the environment, the state directory, the call counter and the process starter. */
export type ListenDependencies = Readonly<{
  env: Readonly<Record<string, string | undefined>>;
  /** The board's state directory, where the wrapper keeps the listeners' slots. */
  stateDir: string;
  /** Counts the `gh` call started. */
  count: (arguments_: readonly string[]) => void;
  spawn?: ListenSpawn;
}>;
