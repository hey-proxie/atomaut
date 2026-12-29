import type { PullNode, PullSnapshots, RepositoryFlow, RepositorySnapshot } from "./pull-snapshot.types.ts";

/** What a fixture was asked, in order. */
export type SnapshotReads = { pulls: [string, number][]; invalidated: string[]; heads: string[]; files: string[] };

/** The options a fixture is made with: the flow, the changed-file pages, the merge-bot heads, and whether the open list is complete. */
export type FixtureOptions = Readonly<{
  flow?: RepositoryFlow;
  /** The pages of changed files after a cursor: by cursor, or asked of a function. */
  files?: Readonly<Record<string, unknown>> | ((cursor: string) => unknown);
  /** Whether a head holds the merge bot (`headHoldsMergeBot`), by `<number>@<head>`. */
  headBots?: Readonly<Record<string, boolean>>;
  /** Whether the open list is cut short. */
  complete?: boolean;
}>;

/** The snapshot of one repository, by its owner and name, or null for a repository the fixture does not hold. */
export type SnapshotOf = (repository: string) => RepositorySnapshot | null;

/** The parts the fixture's readers are made of: what was asked, the snapshot of a repository, the flow, and the options. */
export type ReaderParts = Readonly<{ reads: SnapshotReads; snapshot: SnapshotOf; flow: RepositoryFlow; options: FixtureOptions }>;

/** The fixture's pull requests of one repository, with the options that decide its snapshot. */
export type HeldPulls = { held: readonly RawPullNode[] | undefined; repository: string; complete: boolean; flow: RepositoryFlow };

/** The fixture's snapshots, with what was asked of them. */
export type FixtureSnapshots = PullSnapshots & Readonly<{ reads: SnapshotReads }>;

/** A pull request as a test states GitHub answered it: the fields a node has, each as given and unchecked. */
export type RawPullNode = Partial<Record<keyof PullNode, unknown>>;
