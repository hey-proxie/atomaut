import type { CodeHostRows } from "../../plugins/contracts/code-host-rows.types.ts";
import type { RowsRun } from "../../plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { DashboardFile } from "../../ticket-mode/settings/monitoring-settings.types.ts";
import type { Place } from "../install.types.ts";

/** What a project's repository is read through: the code host's two reads, and the runner they are made with. */
export type DashboardCode = Readonly<{ rows: Pick<CodeHostRows, "treeFilesOf" | "rawFileTextOf">; run: RowsRun }>;

/** What a refresh of the dashboards runs through, for tests to replace. */
export type DashboardSeams = Readonly<{
  /** The folder that holds this release's own dashboards. */
  release: string;
  /** The repositories `tickets.monitoring.dashboards` names, in its order. */
  repositories: () => readonly string[];
  /** The single files `tickets.monitoring.dashboardFiles` names, in its order. */
  files: () => readonly DashboardFile[];
  /** The time now, in ms. */
  now: () => number;
  /** The code host, asked for only when a repository or a file is named. */
  code: () => DashboardCode;
  say: (line: string) => void;
}>;

/** Where the dashboards are refreshed, and what through: each defaults to the live installation. */
export type RefreshDashboardsOptions = Readonly<{ place?: Place; seams?: Partial<DashboardSeams> }>;

/** What a dashboard is known by in Grafana. */
export type DashboardName = Readonly<{ uid: string; title: string }>;

/** A file judged as a project's dashboard: what it is known by, or why it is not one. */
export type Judgement = DashboardName | Readonly<{ refused: string }>;

/** Who holds each uid and each title, by the words the holder is named with. */
export type Claims = Readonly<{ uids: Map<string, string>; titles: Map<string, string> }>;

/** A file of a repository's `grafana/` folder: its text, or why it could not be read. */
export type FetchedFile = Readonly<{ text: string }> | Readonly<{ unreadable: string }>;

/** A repository's `grafana/` folder, by file name; `unreadable` says why the folder itself could not be listed. */
export type FetchedRepository = Readonly<{ files: ReadonlyMap<string, FetchedFile> }> | Readonly<{ unreadable: string }>;

/** A dashboard file to write: where, its text, and the line that says it. */
export type Write = Readonly<{ path: string; text: string; line: string }>;

/** A dashboard file to remove, and the line that says it. */
export type Removal = Readonly<{ path: string; line: string }>;

/** What a refresh of the projects' files does: what it writes and removes, what it warns of and what it refused. */
export type Changes = { writes: Write[]; removals: Removal[]; warnings: string[]; refusals: string[]; troubles: Trouble[] };

/** What could not be installed: the repository, the file or folder by its path there, why, and whether a copy is installed all the same. */
export type Trouble = Readonly<{ repository: string; file: string; reason: string; installed: boolean }>;

/** A trouble as the record keeps it, with when its repository and file were first found in trouble (ms). */
export type Problem = Trouble & Readonly<{ since: number }>;

/** A file named on its own, with what was fetched of it. */
export type ListedFile = DashboardFile & Readonly<{ fetched: FetchedFile }>;

/** One file of one repository as a refresh meets it: what was fetched (`undefined` when the repository no longer holds it) and what is installed. */
export type Slot = Readonly<{ repository: string; name: string; file: string; path: string; fetched: FetchedFile | undefined; installed: string | undefined }>;

/** What a refresh has gathered so far: the claims already made, and the changes. */
export type Plan = Readonly<{ claims: Claims; changes: Changes }>;

/** What the settings name, as it was fetched. */
export type Named = Pick<Holdings, "fetched" | "listed">;

/** What a test's refresh of single files takes: the setting's entries and the time. */
export type ListingRun = Readonly<{ files?: readonly DashboardFile[]; at?: number }>;

/** A test's store that takes single files. */
export type Listing = Readonly<{
  run: (texts: Record<string, string>, options?: ListingRun) => Readonly<{ said: string[]; failure: string; problems: Problem[] }>;
  read: () => string | null;
}>;

/** A version of a listed file that is not taken: its text, why, and what stays installed. */
export type Broken = Readonly<{ text: string; why: RegExp; stands: string }>;

/** What each named repository holds and each file named on its own, in the settings' order, and the claims made before theirs. */
export type Holdings = Readonly<{ fetched: ReadonlyMap<string, FetchedRepository>; listed: readonly ListedFile[]; claims: Claims }>;

/** What one repository holds, and the projects' files installed now. */
export type Sides = Readonly<{ held: FetchedRepository; installed: ReadonlyMap<string, string> }>;

/** One repository as a refresh takes it: its name, what it holds and a place for each of its files. */
export type RepositorySlots = Readonly<{ repository: string; held: FetchedRepository; slots: readonly Slot[] }>;

/** A test's code host: each repository's files by name, `"refused"` for a repository or a file that cannot be read. */
export type World = Record<string, Record<string, string> | "refused">;

/** Something a test does, with nothing given and nothing answered. */
export type Act = () => void;

/** A Grafana annotation query over the metrics store, whose values are the times it marks. */
export type Annotation = Readonly<{ name: string; datasource: Readonly<{ type: string; uid: string }>; enable: boolean; iconColor: string; useValueForTime: boolean; expr: string; titleFormat: string }>;

/** What is read of a dashboard file to add the marks to it. */
export type Annotated = Readonly<{ annotations?: Readonly<{ list?: unknown }> }>;

/** A text to put into a slot, and what it is known by. */
export type Taken = Readonly<{ text: string; dashboard: DashboardName }>;

/** An installed dashboard as a test reads its marks. */
export type Marked = Readonly<{ annotations: Readonly<{ list: readonly unknown[]; enable?: boolean }> }>;
