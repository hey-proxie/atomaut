import type * as boardDataModule from "./board-data.ts";
import type { BoardData } from "./board-data.types.ts";

/** A draft that was read and can be judged: the record the writer intends to add, as parsed. */
export type LoadedDraft = { draft: Draft; };

/** A refusal of the draft: the message to print, and the exit code the refusal ends with. */
export type DraftFailure = { failure: string; exitCode: number; };

/** A draft as it is parsed from its file: the record, or the error the parse gave. */
export type ParsedDraft = { parsed: unknown; } | { error: string; };

/** A record written into the achievements directory: its file, and the order it landed on. */
export type WrittenRecord = { file: string; order: unknown; };

/** A record on disk, as far as its order is concerned. */
export type OrderedRecord = { order: unknown; };

/** A record on disk, as far as its issue and order are concerned: the two fields uniqueness is enforced on, and its file. */
export type ExistingRecord = { issue: unknown; order: unknown; file: string; };

/** A record on disk, named by its file. */
export type RecordFileRef = { file: string; };

/** The board sources the draft is added to: the function that collects the board data, and the one that reads the reported records. */
export type BoardSources = { collectData?: typeof boardDataModule.collect; reportedData?: typeof boardDataModule.reported; };

/** The board as it would be with the draft in it: its data, and the function that renders the body text for that data. */
export type BoardWithRender = { data: BoardData; render: (boardData: BoardData) => string; };

/** The inputs of the decision on a draft: the draft, the body-cap check, the board with the draft in it, and the records on disk. */
export type RefusalInput = {
  draft: Draft;
  capRefusal: (boardData: BoardData, markdown: string) => string | null;
  board: BoardWithRender;
  records?: ExistingRecord[];
};

/** A draft record as the writer handed it in. No field is checked until `missingFields` has read it. */
export type Draft = { claim?: unknown; evidence?: unknown; issue?: unknown; reportedBy?: unknown; at?: unknown; order?: unknown };
