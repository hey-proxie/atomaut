import type { Change, EditFile } from "../api/types.ts";
import type { Row } from "../../../src/ticket-mode/settings-view/settings-view.types.ts";

/** One group of rows as a page draws it. */
export type RowGroup = Readonly<{ group: string; rows: readonly Row[] }>;

/** What the rows are filtered by: the words typed in the search line, and whether the defaults are shown. */
export type RowFilter = Readonly<{ query: string; showDefaults: boolean }>;

/** What has been typed, by row id. A row with no entry shows what the file holds. */
export type Drafts = Readonly<Record<string, string>>;

/** The drafts a save has just sent, by row id, next to the drafts that are typed. */
export type DraftsAndSettled = Readonly<{ drafts: Drafts; settled: Drafts }>;

/** A change staged on a row: the row it is on, and the request that would make it. */
export type Staged = Readonly<{ id: string; file: EditFile; row: Row; change: Change; draft: string }>;

/** The staged changes of the typed drafts, and, for a draft that does not read, what is wrong with it (said on its row, and not staged). */
export type Staging = Readonly<{ staged: readonly Staged[]; problems: Readonly<Record<string, string>> }>;

/** The lists a staging fills in as it goes through the rows: the changes staged, and the problems found, by row id. */
export type StagingCollector = Readonly<{ staged: Staged[]; problems: Map<string, string> }>;

/** How a draft reads: the change it makes, or why it does not read. */
export type DraftReading = Readonly<{ change: Change }> | Readonly<{ problem: string }>;

/** The options of a test's change to a row: whether the change is made, which is true unless it says otherwise. */
export type ChangeFlag = Readonly<{ changed?: boolean }>;
