import type { PullNode, PullSnapshots, RepositoryFlow, RepositorySnapshot } from "./pull-snapshot.types.ts";
import type { FixtureOptions, FixtureSnapshots, HeldPulls, RawPullNode, ReaderParts, SnapshotOf, SnapshotReads } from "./pull-snapshot-fixture.types.ts";

/** A repository that is not private, so it has no merge flow. */
export const PUBLIC_REPOSITORY: RepositoryFlow = { private: false, mergeBot: false };

/**
 * Snapshots that hold the one pull request `pull`, as number 806 of `netboxlabs/nbl-ui-netbox` unless `pull` names its own `number`.
 * @param pull the pull request the snapshots hold
 * @param options the fixture's options
 * @param repository the repository the pull request is in, as owner/name
 */
export function snapshotsHolding(pull: RawPullNode, options: FixtureOptions = {}, repository = "netboxlabs/nbl-ui-netbox"): FixtureSnapshots {
  return snapshotsOf({ [repository]: [{ number: 806, ...pull }] }, options);
}

/**
 * Snapshots that answer `pulls` (by repository `owner/name`), and `null` for any repository or pull request they do not hold.
 * The answers are a table, so a test names the pull request and nothing of the query that read it.
 * @param pulls the pull requests each repository holds, keyed by owner/name
 * @param options the fixture's options
 */
export function snapshotsOf(pulls: Readonly<Record<string, readonly RawPullNode[]>>, options: FixtureOptions = {}): FixtureSnapshots {
  const flow = options.flow ?? PUBLIC_REPOSITORY;
  const reads: SnapshotReads = { pulls: [], invalidated: [], heads: [], files: [] };
  const snapshot: SnapshotOf = (repository) => snapshotIn({ held: pulls[repository], repository, complete: options.complete ?? true, flow });
  return { reads, ...readersOf({ reads, snapshot, flow, options }) };
}

function readersOf({ reads, snapshot, flow, options }: ReaderParts): PullSnapshots {
  return {
    snapshot: async (repository) => snapshot(repository),
    pull: pullReader(reads, snapshot, flow),
    invalidate: (repository) => { reads.invalidated.push(repository); },
    forget: () => {},
    headHoldsMergeBot: headBotReader(reads, options),
    moreFiles: filesReader(reads, options),
  };
}

function snapshotIn({ held, repository, complete, flow }: HeldPulls): RepositorySnapshot | null {
  return held === undefined ? null : { repository, at: 0, complete, flow, pulls: new Map((held as readonly PullNode[]).map((node) => [node.number, node])) };
}

function pullReader(reads: SnapshotReads, snapshot: SnapshotOf, flow: RepositoryFlow): PullSnapshots["pull"] {
  return async (repository, number) => {
    reads.pulls.push([repository, number]);
    const node = snapshot(repository)?.pulls.get(number);
    return node === undefined ? null : { node, flow };
  };
}

function headBotReader(reads: SnapshotReads, options: FixtureOptions): PullSnapshots["headHoldsMergeBot"] {
  return async (_repository, number, head) => {
    reads.heads.push(`${number}@${head}`);
    return options.headBots?.[`${number}@${head}`] === true;
  };
}

function filesReader(reads: SnapshotReads, options: FixtureOptions): PullSnapshots["moreFiles"] {
  return async (_repository, _number, cursor) => {
    reads.files.push(cursor);
    const page = typeof options.files === "function" ? options.files(cursor) : options.files?.[cursor];
    if (page === undefined) throw new Error(`no page after ${cursor}`);
    return page;
  };
}

/** A clock the test moves. */
export function clock() {
  let now = Date.parse("2026-10-28T10:00:00Z");
  return { now: () => now, advance: (ms: number) => { now += ms; } };
}
