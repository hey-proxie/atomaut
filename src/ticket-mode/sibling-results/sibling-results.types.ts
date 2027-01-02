import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import type { FilingMarks } from "../board-filing/held/marks.types.ts";

/** One place a finished ticket named and did not fix, as its merged pull requests wrote it. */
export type Found = Readonly<{ place: string; reason: string }>;

/** A leftover of a ticket, marked: `open` when its reason names no measured difference, `timing` when it gives timing as the reason. */
export type Leftover = Found & Readonly<{ ticket: string; open: boolean; timing: boolean }>;

/** One place of one or several tickets: its name, how many units it names, and every leftover written about it. */
export type Place = Readonly<{ name: string; units: number; tickets: readonly string[]; leftovers: readonly Leftover[]; open: boolean; timing: boolean }>;

/** One place of a shared reason, as it is saved. */
export type SharedPlace = Readonly<{ name: string; tickets: readonly string[]; reason: string; open: boolean }>;

/** Places that give the same reason. `kind` is `timing`, or names the words they share. */
export type Shared = Readonly<{ kind: string; places: readonly SharedPlace[] }>;

/** What `leftovers.json` in a finished ticket's folder holds. */
export type LeftoversFile = Readonly<{
  v: 1;
  ticket: string;
  parent: string | null;
  at: number;
  /** When the ticket's last pull request merged (ms), or its run finished where the log holds no merge (HEY-720). A file saved before that has none. */
  endedAt?: number;
  pulls: readonly string[];
  leftovers: readonly Leftover[];
  shared: readonly Shared[];
  /** What a file saved without an end time held, and when, kept when its ticket is read again: a dismissal made by then covers it (HEY-720). */
  earlier?: Readonly<{ at: number; shared: readonly Shared[] }>;
}>;

/** A file that holds leftovers and could not be read, and why. */
export type UnreadFile = Readonly<{ path: string; why: string; text: string | null }>;

export type AllLeftovers = Readonly<{ files: readonly LeftoversFile[]; unread: readonly UnreadFile[] }>;

/** A shared reason as the one filing it is held as. */
export type Proposal = Readonly<{ id: string; at: number; title: string; description: string; tickets: readonly string[]; places: readonly string[] }>;

/** The read of a merged pull request's findings. */
export type FindingsRead = NonNullable<CodeHost["readMergedFindings"]>;

/** What the planner's brief says of the siblings' leftovers: the section, the file with all of them, and the places and keys shown. */
export type SiblingSection = Readonly<{ text: string; full: string; shown: readonly string[] }>;

/** One unit of a page: `18627`, `links` and `51`. */
export type Unit = Readonly<{ page: string; word: string; number: number }>;

/** What a place's words name: its units, its pages, and whether it is a page and nothing else. */
export type Named = Readonly<{ units: readonly Unit[]; pages: readonly string[]; isBare: boolean }>;

/** A leftover with what its place names. */
export type Entry = Readonly<{ leftover: Leftover; named: Named }>;

/** One heading above a line: its depth and its words. */
export type Heading = Readonly<{ level: number; words: string }>;

/** A leftover that is still being read: its place, and the lines of its reason so far. */
export type Open = { place: string; lines: string[]; level: number | null };

/** The ticket a brief's section is for, the path of the file with every leftover, and the section's heading. */
export type Asked = Readonly<{ key: string; parent: string; full: string; title: string }>;

/** What a refresh reads merged pull requests with, and the tickets whose last read failed. */
export type Reading = Readonly<{ read: FindingsRead; behind: Set<string> }>;

/** A ticket, its parent and what it left. */
export type OwnLeftovers = Readonly<{ key: string; parent: string | null; endedAt?: number; leftovers: readonly Leftover[] }>;

/** A brief's section, and the places it lists. */
export type Fitted = Readonly<{ text: string; listed: readonly Place[] }>;

/** A batch's brief and the folder it is written in. */
export type WrittenBrief = Readonly<{ directory: string; brief: string }>;

/** Where a sibling section goes: the ticket's folder, and the section's heading. */
export type SectionPlace = Readonly<{ directory: string; title?: string }>;

/** The pages a place names, and its units. */
export type Parts = { units: Unit[]; pages: string[] };

/** The entries being grouped, and which of them are one place so far. */
export type Grouping = Readonly<{ entries: readonly Entry[]; groups: Groups }>;

/** Which entries are one place. */
export type Groups = { join(one: number, two: number): void; rootOf(index: number): number };

/** One file's shared reason, under the id it is held as; `isOwn` for a ticket with no parent. */
export type SharedFound = Readonly<{ id: string; isOwn: boolean; kind: string; places: readonly SharedPlace[]; at: number }>;

/** The places that give one reason for one parent, as the files put them together. */
export type Reason = Readonly<{ id: string; kind: string; places: readonly SharedPlace[]; at: number }>;

/** What one round of a shared reason is decided from: what may ask, what is saved at all, every file, and the marks. */
export type Rounds = Readonly<{ asked: Reason | undefined; saved: Reason; files: readonly LeftoversFile[]; marks: FilingMarks }>;

/** Says whether the place called `name` is among those covered. */
export type NameCheck = (name: string) => boolean;

/** Whether a person released or merged a round, so that it is theirs whatever is left of it. */
export type Decided = Readonly<{ isDecided: boolean }>;
