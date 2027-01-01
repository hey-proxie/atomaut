import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Clone, DiffRow, Found, History } from "./find.types.ts";

/** What the board kept of one repository: when it was last asked for, the branch and paths it answered for, and the move of each moved path of that repository, by its `<repo>:<path>`. `moves` is unset until a read succeeds. */
export type KeptMoves = Readonly<{ at: number; asked: string; moves?: ReadonlyMap<string, Found> }>;

/** What a pool's reads keep of one clone between them: what git said of its branch, the pull requests' file lists by commit, the end of the last read begun, and whether the pass's read is under way. */
export type CloneMemory = { history: History; diffs: Map<string, readonly DiffRow[]>; turn: Promise<unknown>; isReading: boolean };

/** One read of a clone, run in its turn. */
export type CloneRead<T> = () => Promise<T>;

/** The paths one repository's read is asked about, each with the earliest time a run that claims it cares about. */
export type Claims = ReadonlyMap<string, number>;

/** Which paths of a run a read is asked about. */
export type PathsOf = (entry: Entry) => readonly string[];

/** One repository's read: its name, the clone and the paths asked about. */
export type RepositoryRead = Readonly<{ repository: string; clone: Clone; claims: Claims }>;

/** One repository's paths as the plan of one run claims them. */
export type RunRepository = Readonly<{ entry: Entry; repository: string; claims: Claims }>;

/** A path in its repository, and the time from which its removal matters to the run that claims it. */
export type DatedPath = Readonly<{ repository: string; path: string; since: number }>;
