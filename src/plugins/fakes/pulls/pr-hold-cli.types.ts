import type { CodeHost } from "../../contracts/code-host.types.ts";
import type { createFakeCodeHost } from "../code-host.ts";

/** A pull request one repository holds. `closes` are the rows it closes: by number in its own repository (`1300`), or as `owner/repo#number` in another. */
export type HoldPull = { labels?: string[]; comments?: string[]; armed?: boolean; body?: string; closes?: (number | string)[] };

/** A row: in the repository itself by its number (`"1325"`), in another by `owner/repo#number`. */
export type HoldRow = { state?: "OPEN" | "CLOSED"; labels?: string[]; body?: string; comments?: string[] };

/** The fake world of one repository the command may be aimed at: its pulls, rows, labels, refusals and the closing pulls it cannot read. */
export type HoldRepositorySpec = {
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
export type HoldSpec = { home: string; repos: Record<string, HoldRepositorySpec> };

/** The project the command reads its declared repositories from: the first, and each other repository by its key. */
export type HoldProject = { first: string; keyed: Record<string, string> };

/** What a held command left of one repository after the command: its pulls, its labels and what was written to it. */
export type HoldRepositoryAfter = { pulls: Record<number, { labels: string[]; comments: string[]; armed: boolean }>; repoLabels: string[] | null; written: string[] };

/** What a held command returned: its exit status and output, what it asked of each repository, and each repository after it ran. */
export type HoldRun = { status: number | null; stdout: string; stderr: string; asked: string[]; repos: Record<string, HoldRepositoryAfter> };

/** The fake code host of one repository. */
export type FakeHost = ReturnType<typeof createFakeCodeHost>;

/** The code host that sends each call to its repository's world, what was asked of it, and each world as it is afterwards. */
export type EnteredWorld = { codeHost: CodeHost; asked: string[]; after: () => Record<string, HoldRepositoryAfter> };

/** What the rows are routed with: each repository's host, the home repository, and where each call is noted. */
export type RoutedRowsInput = { hosts: Map<string, FakeHost>; home: string; asked: string[] };

/** A row a pull request closes, as the fake code host takes it: its number, its labels and the repository it is in when that is not the pull request's own. */
export type ClosedRow = { number: number; labels: string[]; repo?: string };

/** The request an operation of the fake rows is called with, when it names a repository. */
export type RowRequest = Partial<Record<"repo" | "how" | "label" | "createdWith" | "fields" | "number", unknown>> | null;
