/** The project's code repositories are read as `{ key, repo }`: the key is empty for the project's first repository. */
export interface CodeRepository {
  key: string;
  repo: string;
}

/** The seams `absentRegionTopDirectoryReason` is read with; absent, the real ones are used. */
export interface AbsentRegionTopDirectoryDependencies {
  code?: readonly CodeRepository[];
  trackerRepo?: string;
  checkoutOf?: (key: string) => string | null;
  topLevelState?: (checkout: string, top: string) => boolean | null;
  present?: (checkout: string) => boolean;
  act?: string;
}

/** A Region entry whose top-level directory its repository does not have, with the repository it builds in. */
export type TopDirectoryEntry = { token: string; top: string; repo: CodeRepository };

/** The switches `fileRefusalReason` is given. */
export interface FileRefusalOptions {
  specBlock?: boolean;
}

/** The seams `bareKeyedRegionReason` is read with; absent, the real ones are used. */
export interface BareKeyedRegionDependencies {
  code?: readonly CodeRepository[];
}

/** A tracker of the project: the repository its rows are filed in, and its board. */
export type Tracker = import("../project/project-config.types.ts").Tracker;

/** The number of an open row, as the tracker reads it. */
export type RowNumber = { number: number; };

/** A body flag's reading: the body it names, or null when the flag names no readable text. */
export type BodyFlag = { body: string | null };
