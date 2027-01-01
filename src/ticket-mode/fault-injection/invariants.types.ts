import type { RunStatus } from "../board-view/view-types-and-filters.types.ts";
import type { FixtureInstance } from "./fixture-instance.ts";
import type { ExternalWrite } from "./write-ledger.types.ts";

/** One run as the scenario left it, as far as the checks read it: `pulls` are the pull requests the board has on record for it, and `isOver` says it finished and is not parked for a person. */
export type ObservedRun = Readonly<{ key: string; status: RunStatus; isOver: boolean; pulls: readonly string[] }>;

/** What a scenario left behind, read from the queue and from the fakes' own record. */
export type Observed = Readonly<{
  /** The tickets the scenario queued. */
  queued: readonly string[];
  runs: readonly ObservedRun[];
  writes: readonly ExternalWrite[];
  /** The tickets that were given a second workspace while one of theirs was open, at any moment. */
  doubled: readonly string[];
  /** The herdr workspaces still open, each with its ticket. */
  workspaces: ReadonlyArray<Readonly<{ id: string; key: string }>>;
  /** Each commit a scripted worker made, and whether its run's folder still holds it. */
  commits: ReadonlyArray<Readonly<{ key: string; name: string; isKept: boolean }>>;
  /** Each pull request a run opened, and whether it merged. */
  pulls: ReadonlyArray<Readonly<{ key: string; url: string; isMerged: boolean }>>;
  /** The outcome kinds each ticket's workers wrote. */
  outcomes: ReadonlyMap<string, ReadonlySet<string>>;
}>;

/** What a test does to the fixture to break one of the four. */
export type Breach = (fixture: FixtureInstance) => Promise<void> | void;
