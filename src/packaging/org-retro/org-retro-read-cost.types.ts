import type { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

/** A merged pull request of the code repository, as the read-cost fixture builds it. */
export type MergedPullRequest = { number: number; body: string; headRefName: string; mergedAt: string; updatedAt: string; mergeCommit: { oid: string }; files: { path: string }[] };

/** The options of a merged pull request fixture: how long ago it merged, its body, and how long ago it was last updated. */
export type MergedPullOptions = { minutes?: number; body?: string; updated?: number; };

/** The acceptance file a read asks for: its repository, path and the commit it is read at. */
export type AcceptanceReadRequest = { repo: string; path: string; oid: unknown; };

/** A scene that runs inside a scratch directory it is handed. */
export type ScratchDirectoryScene = (directory: string) => void;

/** The fake code host as the fixture reaches its rows world. */
export type RowsWorldHost = { rowsWorld: ReturnType<typeof createFakeCodeHost>["rowsWorld"] };

/** A row of a merged-pull-request mark: the pull request's number and the body that names the tracker row. */
export type MarkedRow = { number: number; body: string; };
