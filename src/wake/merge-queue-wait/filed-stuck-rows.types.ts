import type { CommandRunner, LineWriter } from "../index.types.ts";
import type { Asker } from "./stuck-cause-keys.types.ts";

/** A Project board a row is put on: `gh project item-add <number> --owner <owner>`. */
export type Board = { owner: string; number: number; };

/** The subject of a stuck-cause row: what it is about, the repository the cause is in, and the cause key. */
export type StuckRowSubject = { ref: string; repo: string; key: string; };

/** A stuck-cause row to be filed: its subject, and the board it goes on, or `null` when none is declared. */
export type RowFiling = StuckRowSubject & { board: Board | null; };

/** The title and body of the row filed for a stuck cause. */
export type RowWording = { title: string; body: string; };

/** The parts a row's wording is built from: its subject, the sentence offering the order, and the sentence saying how to answer. */
export type WordingParts = { ref: string; repo: string; offered: string; answer: string; };

/** The wording parts of a cause that is worded by its own kind, such as `ci-class` or `merge-queue`. */
export type OtherCauseWordingParts = WordingParts & { kind: string; };

/** A filed row's location on the code host: its URL and its number. */
export type FiledRowLocation = { url: string; number: number; };

/** A filed row to be put on a board, with the seam its status is set through. */
export type BoardedRow = FiledRowLocation & { board: Board; run: CommandRunner; };

/** The title and cause key that identify a filed row. */
export type FiledRowIdentity = { title: string; key: string; };

/** The seams a filed row is closed through: `gh` and the log. */
export type RowCloseSeams = { run: CommandRunner; log: LineWriter; };

/** The seams a filed row is asked again through: `gh`, the log and the asker. */
export type RowAskSeams = RowCloseSeams & { ask: Asker; };

/** Places a row through `gh`, returning its number, or `null` when it is not numbered. */
export type RowPlacer = (run: CommandRunner) => number | null;

/** A row identified by its number. */
export type RowNumber = { number: number; };

/** A label on a row, by its name. */
export type RowLabel = { name: string; };

/** A parked row read for closing: its number, its title and its labels. */
export type ParkedRow = RowNumber & { title: string; labels: RowLabel[]; };

/** A filed row being closed: its number, the cause key it asked about, and the seams. */
export type FiledRowClose = { row: RowNumber; key: string; } & RowCloseSeams;

/** The rows of a title being closed: its identity, the seams, and the numbers of the rows closed so far. */
export type ParkedRowsClose = FiledRowIdentity & RowCloseSeams & { closed: number[]; };

/** A filed row asked again: its identity, and how it is placed when the ask is due. */
export type FiledRowAsk = FiledRowIdentity & { place: RowPlacer; };

/** A closed row that asked about its cause, and how long ago it was closed in ms. */
export type DueClosedRow = { closed: RowNumber; elapsed: number; };

/** A row read by its title, with its number, its state and the time it was closed. */
export type TitledRow = { number: number; title: string; state: string; closedAt: string | null; };

/** The fields the once-more comment is written from: the cause key, the row that asked before, and the time since it was closed. */
export type FiledReaskComment = { key: string; closed: number; elapsedMs: number; };
