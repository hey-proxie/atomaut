import type { readAgents } from "../agents/herdr-agents.ts";
import type { GhRun } from "../board/board-data.types.ts";
import type { githubTicketAdapter } from "../ticket-port/github-adapter.ts";
import type { BoardFacts, BoardRow, DeclaredTracker, EpicChildren } from "./board-truth-shapes.types.ts";

/** The optional reads and inputs of `readBoardFacts`. */
export type BoardFactsOptions = { run?: GhRun; agents?: typeof readAgents; now?: number; openRows?: BoardRow[]; waitFacts?: BoardFacts["waitFacts"]; trackers?: DeclaredTracker[]; };

/** The reads and the clock that one keyed tracker's facts are built from. */
export type OtherTrackerReads = { run: GhRun; now: number; liveSessions: string[] | null; };

/** A read with no inputs of its own, such as one `gh` call. */
export type ReadThunk<T> = () => T;

/** What a read gave: its value, or the reason it was refused. */
export type ReadOutcome<T> = { value: T } | { why: string };

/** The epic a child read is for, with the port and the reads its children are asked through. */
/** A child a parent epic lists, as the epic's `relations.children` gives it. */
export type ChildRef = NonNullable<ReturnType<ReturnType<typeof githubTicketAdapter>["readItem"]>>["relations"]["children"][number];

/** The input of reading one epic's children. */
export type EpicChildrenInput = Readonly<{ epic: BoardRow; port: ReturnType<typeof githubTicketAdapter>; repo: string; run: GhRun; }>;

/** The open rows and the reads that the children of every all-closed epic are asked through. */
export type EpicChildrenScope = Omit<EpicChildrenInput, "epic"> & { openRows: BoardRow[]; };

/** The children of all-closed epics as they are collected: `byEpic` and `rulings` are filled in as each epic is read. */
export type EpicChildrenAccumulator = EpicChildrenInput & { byEpic: Record<number, BoardRow[]>; rulings: Record<string, string | null>; };

/** The closed children of one epic, and the `Chairman-ruling:` URLs they carry. */
export type EpicChildrenRead = { closed: BoardRow[]; rulingUrls: string[] };

/** The children of the open epics, or the reason they were not read. */
export type EpicChildrenOutcome = { epicChildren: EpicChildren } | { epicChildren: null, epicChildrenWhy: string };

/** The repository, reader and clock that the day's prose facts are read with. */
export type ProseFactsInput = { repo: string; run: GhRun; now: number; };

/** The repository, reader, clock and start of the window that a day's comments are read with. */
export type DayReadInput = { repo: string; run: GhRun; now: number; since: string; };
