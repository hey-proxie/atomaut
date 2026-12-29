import type { IssueRow } from "../board-data/issue-listing.types.ts";
import type { GhRun } from "./board-data.types.ts";
import type { facts } from "./board-report.ts";

/** Reads one named flag from the command line, or undefined when it was not given. */
export type FlagReader = (name: string) => string | undefined;

/** The options of the check for an already posted edition: its day, the report issue, the instant to look back from, and the gh call. */
export type EditionPostedOptions = { day: string; issue: string; now?: Date; run?: GhRun; };

/** Answers the tool version line, or throws, or answers nothing, when it cannot. */
export type ToolVersionReader = () => string;

/** A tracker as the config declares it: its key, empty for the home tracker, and its repository as owner/name. */
export type TrackerDeclaration = { key: string; repo: string; };

/** One tracker's reading: its open, ready and closed rows, or the reason it could not be read. */
export type TrackerReading = { key: string; repo: string; open?: IssueRow[]; ready?: IssueRow[]; closed?: IssueRow[]; unread?: string; };

/** The options of reading the other trackers: the declared trackers, the window's start, and the gh call. */
export type OtherTrackersOptions = { trackers: readonly TrackerDeclaration[]; since: string; run?: GhRun; };

/** The request to read one tracker: its declaration, the window's start, and the gh call. */
export type TrackerReadRequest = { key: string; repo: string; since: string; run: GhRun; };

/** Everything the report's sections read, as `facts` gathers it. The rows of every issue are not read by any section, and an edition may hold no other tracker. */
export type ReportFacts = Omit<ReturnType<typeof facts>, "all" | "otherTrackers"> & Partial<Pick<ReturnType<typeof facts>, "otherTrackers">>;

/** A thrown value, as far as its message is read. */
export type Thrown = { message?: unknown };

/** The rows the Queue section counts. */
export type QueueFacts = { open: IssueRow[]; ready: IssueRow[]; awaiting: IssueRow[] };
