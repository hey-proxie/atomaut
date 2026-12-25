/** A pull request one repository holds. `closes` are the rows it closes: by number in its own repository (`1300`), or as `owner/repo#number` in another. */
export type HoldPull = { labels?: string[]; comments?: string[]; armed?: boolean; body?: string; closes?: (number | string)[] };

/** A row: in the repository itself by its number (`"1325"`), in another by `owner/repo#number`. */
export type HoldRow = { state?: "OPEN" | "CLOSED"; labels?: string[]; body?: string; comments?: string[] };

/** The fake world of one repository the command may be aimed at: its pulls, rows, labels, refusals and the closing pulls it cannot read. */
export type HoldRepoSpec = {
  pulls?: Record<string | number, HoldPull>;
  rows?: Record<string | number, HoldRow>;
  /** The labels the repository holds: a label added that is not among them is refused as `not found` unless the caller asked for it to be made. Absent: the repository holds every label. */
  repoLabels?: string[];
  /** A write refused with this message, named as the fake notes it (`editHeldPullLabel #9001 add hold:worker-judge`). */
  refuse?: Record<string, string>;
  /** Pull requests GitHub lists as closing a row (`owner/repo#number`) that cannot be read. */
  closingUnread?: Record<string, { number: number; repo: string }[]>;
};

/** `home` is the repository a call that names none is aimed at; `repos` is one fake world for each repository the command may be aimed at. */
export type HoldSpec = { home: string; repos: Record<string, HoldRepoSpec> };

/** The project the command reads its declared repositories from: the first, and each other repository by its key. */
export type HoldProject = { first: string; keyed: Record<string, string> };

/** The project and the fake world a held command runs over. */
export type HoldWorld = { project: HoldProject; spec: HoldSpec };

/** What the child left of one repository after the command: its pulls, its labels and what was written to it. */
export type HoldRepositoryAfter = { pulls: Record<number, { labels: string[]; comments: string[]; armed: boolean }>; repoLabels: string[] | null; written: string[] };

/** What a held command returned: its exit status and output, what it asked of each repository, and each repository after it ran. */
export type HoldRun = { status: number | null; stdout: string; stderr: string; asked: string[]; repos: Record<string, HoldRepositoryAfter> };
