import type { ChromiumReport } from "../install/programs/chromium.types.ts";
import type { Size } from "./ui-server/capture.types.ts";

/** One child process the capture started, and what it said. `kill` sends SIGTERM; `stop` does that too, and resolves once the child has exited. */
export type Running = Readonly<{ stderr: () => string; exited: () => boolean; kill: () => void; stop: () => Promise<void> }>;

/** What a browser is asked to show: the page's address, the paired session, the size, the section that marks it drawn, and the file to write. */
export type Shot = Readonly<{ url: string; origin: string; cookie: Readonly<{ name: string; value: string }>; size: Size; ready: string; path: string }>;

/** What a capture runs with: the checkout, the requirements, and the things it starts, asks and writes. Tests inject each. */
export type CaptureDependencies = Readonly<{
  checkout: string;
  /** The root of the atomaut checkout the working directory is in ({@link checkoutAround}), or null when it is in none. */
  workingCheckout: () => string | null;
  /** Says one line to the person, beside the PNG's path, which alone goes to stdout. */
  note: (line: string) => void;
  env: Readonly<Record<string, string | undefined>>;
  chromium: () => ChromiumReport;
  /** Where the board's build is (`ui-build.ts`), or null when there is none: the board is its missing-build page then, which has no page to capture. */
  build: () => string | null;
  /** A new, empty throwaway directory, which the capture removes when it ends. */
  tmp: () => string;
  /** A port nothing is listening on, on 127.0.0.1, free when it is asked. */
  freePort: () => Promise<number>;
  /** Starts `file` with `commandArguments` and `environment`, its stdout dropped, and returns it. */
  spawn: (file: string, commandArguments: string[], environment: Record<string, string>) => Running;
  /** Whether something answers on 127.0.0.1:`port`. */
  listening: (port: number) => Promise<boolean>;
  request: typeof fetch;
  /** Opens a headless browser at `shot.url`, with `shot.cookie`, at `shot.size`, waits for `shot.ready`, and writes `shot.path`. */
  shoot: (shot: Shot) => Promise<void>;
  /** Copies the queue whose `queue.json` is `from` into the throwaway state directory, whole in one file, which the board started there moves into a database of its own. */
  copyQueue: (from: string, to: string) => void;
  remove: (directory: string) => void;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}>;

/** One capture as asked for: the route, the size, where the PNG goes, and the queue a worker can show, if any. */
export type CaptureRequest = Readonly<{ route: string; size: Size; out: string; queue: string | null }>;

/** The throwaway directory a capture works in, the children it has started, and what it captures. */
export type Throwaway = Readonly<{ directory: string; children: Running[]; request: CaptureRequest; dependencies: CaptureDependencies }>;

/** What a wait for a child's port is given: the port, the child, its command name and the dependencies. */
export type PortWait = Readonly<{ port: number; child: Running; name: string; dependencies: CaptureDependencies }>;

/** The command line as `parseArgs` reads it: the route, and the value each optional flag was given. */
export type CaptureArguments = Readonly<{ route: string; size: string | undefined; out: string | undefined; queue: string | undefined }>;

/** Ends a capture's exit cleanup, which the capture calls once it has ended on its own. */
export type RemovesExitCleanup = () => void;

/** A child that runs until it is stopped, and says its stderr. `exited` makes it report that it has exited already. */
export type Child = Running & { stopped: boolean };

/** What a test's stand-in spawn was asked to start: the program, its arguments and its environment. */
export type Spawned = { file: string; args: string[]; env: Record<string, string> };

/** The rig a test builds: its dependencies, the folders it uses, and what the stand-ins recorded. */
export type Harness = Readonly<{ deps: CaptureDependencies; directory: string; outDirectory: string; spawned: Spawned[]; children: Child[]; shots: Shot[]; copies: [string, string][]; hosts: string[]; request: CaptureRequest }>;

/** Makes each child a test's capture starts. */
export type ChildStart = () => Child;

/** The options of a test child: its stderr, and whether it has exited already. */
export type ChildOptions = Readonly<{ stderr?: string; exited?: boolean }>;

/** The host file and the UI port of a throwaway board that answers. */
export type StartedBoard = Readonly<{ hostPath: string; uiPort: number }>;

/** A paired session cookie, as the browser carries it. */
export type SessionCookie = Readonly<{ name: string; value: string }>;

/** Tells whether a path is an existing folder. */
export type DirectoryTest = (path: string) => boolean;

/** The facts a throwaway host file is written from: the checkout, the state and bin folders, the two ports and the key's path. */
export type ThrowawayFacts = Readonly<{ checkout: string; stateDir: string; binDir: string; port: number; uiPort: number; keyPath: string }>;

/** The part of a checkout's package.json the command reads: its name, which may be anything. */
export type PackageManifest = { name?: unknown };

/** Reads the text a stream has written so far. */
export type ReadText = () => string;
