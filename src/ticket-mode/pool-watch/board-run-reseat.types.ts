import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { TakeBack } from "./publish-run.types.ts";
import type { BoardRunLaunch } from "../pool-start/writer-and-publish-starts.types.ts";

/** A new-ticket, check or publish run as a look read it, with what starting it again needs from its watch. */
export type BareRun = Readonly<{
  place: RunPlace;
  seen: string;
  quick: boolean;
  /** The workspace on the run's record. */
  workspace: string | undefined;
  /** Whether it waits for its person: it is then told nothing when it is started again. */
  waiting: boolean;
  /** Whether ending its turn with no outcome is a question to its person, as a Grill run's is. */
  stopsToAsk: boolean;
  /** Whether its folder holds only its own sessions, so the newest of them is its own. */
  ownsFolder: boolean;
  /** Whether it is still running now, which a stop during an awaited call changes. */
  isUnderWay: () => boolean;
  /** What it is started with. Throws when the board may no longer start such a run. */
  launch: () => BoardRunLaunch;
  /** Records what must hold before its workspace goes, and returns what takes that back when it does not. */
  beforeClose: () => TakeBack;
  record: (opened: Readonly<{ workspace: string; pane: string }>) => void;
  fail: (reason: string) => void;
}>;

/** What the board read of a run's pane since the last restart, in the workspace it read. */
export type PaneNote = Readonly<{ restart: number; workspace: string | undefined; bare: boolean; done: boolean; said: boolean }>;

/** What a bare run is started again with, all of it checked before its workspace is closed. */
export type NewStart = Readonly<{ workspace: string; session: string; launch: BoardRunLaunch }>;

/** A run started again, with what it was started from and the pane it opened in. */
export type AdoptedStart = NewStart & Readonly<{ opened: Readonly<{ workspace: string; pane: string }> }>;

/** A run's herdr name, and whether the look at it is a quick one. */
export type LookAt = Readonly<{ name: string; quick: boolean }>;
