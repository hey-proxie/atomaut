import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { Readers } from "../placeholders.types.ts";
import type { Clock } from "../sources/watched.types.ts";
import type { WalkDependencies } from "./walk.types.ts";
import type { createWatchList } from "./watch-list-program.ts";

/** How one kind of thing is watched: its placeholder, its label and link, and the states after which nothing can change. */
export type WatchableKind = {
  id: RegExp; placeholder: (id: string) => string; label: (id: string) => string; terminal: readonly string[];
  link: ((repository: string, id: string) => string) | null;
};

/** The line a command prints: `say` is what the command prints. A refusal is a value and not a throw, and nothing is written when it happens. */
export type Outcome = { outcome: "done" | "already" | "refused"; say: string };

/** What a watch list is given: the ledger it keeps, the readers that read a thing's state, and the clock. */
export type Ports = { ledger: WalkDependencies["ledger"]; readers: Readers; now: () => number };

/** One watch on a thing, as the ledger folds it. */
export type Watch = { thing: string; kind: string; id: string; messageRef: string; addedAt: string; baselineHash: string; toldHash: string | null; active: boolean; ended: boolean };

/** A thing that is watched, by its kind and its id. */
export type WatchThing = { kind: string; id: string; };

/** A thing that is watched, with the message ref it is watched under. */
export type WatchThingRef = WatchThing & { ref: string };

/** One active watch as `watch list` shows it. */
export type WatchListing = { thing: string; label: string; since: string; messageRef: string; };

/** The files of a host that the fleet and the gate are read from. */
export type FleetPaths = { statePath: string; capturesPath: string; };

/** The files of a host that the readers are built on. */
export type HostFiles = { fleet: FleetPaths; gateRecordPath?: string; };

/** What `hostFiles` is given: the checkout root and where a refusal is printed. */
export type HostFilesInput = { root: string; err: LineSink };

/** Prints one line of the command's output. */
export type LineSink = (line: string) => void;

/** A ledger line read for the fold, with the watches it has built so far. */
export type WatchFold<Line extends LedgerLine> = { line: Line; watches: Map<string, Watch>; };

/** A line of the watch list's own: it names the thing it is about. */
export type ThingLine = LedgerLine & { thing: string };

/** What a `watch` command is performed with. */
export type PerformInput = { watches: ReturnType<typeof createWatchList>; verb: string; positionals: string[]; ref: string | undefined; };

/** What a command gives back: the lines it prints and its exit code. */
export type CommandResult = { lines: string[]; code: number; };

/** An assertion that a command line only reads the system. */
export type ArgvAssertion = (argv: readonly string[]) => void;

/** Runs a command and gives what it printed. */
export type ArgvRunner = (argv: string[]) => Promise<string>;

/** The status and conclusion GitHub gives a run, as a test reads them. */
export type RunStatus = { status: string; conclusion: string | null; };

/** The settings of a test ledger: whether it holds the chairman's accepted message. */
export type LedgerOptions = { holdsMessage?: boolean; };

/** A placeholder that could not be read, with the reason it could not. */
export type PlaceholderFailure = { placeholder: string; reason: string; };

/** The values read for the placeholders, and the ones that failed. */
export type PlaceholderReading = { values: Map<string, string>; failures: PlaceholderFailure[]; };

/** The checkout root and home a command is run in, for a test. */
export type CliPlace = { home: string; root: string; };

/** The settings a command test runs with: messaging on or off, the environment, and the states the readers answer with. */
export type RunOptions = { messaging?: boolean; env?: Record<string, string | undefined>; states?: Record<string, string>; };

/** What the real reads use: the clock, and the files `hostFiles` names; each defaults to the live host. */
export type WatchReadersOptions = Readonly<{ now?: Clock; files?: Partial<HostFiles> }>;
