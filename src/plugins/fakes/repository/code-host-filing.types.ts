import type { MilestoneRead, RoadmapFieldRead, RoadmapItemRead } from "../../contracts/code-host-rows-facts.types.ts";

/** What filing reads of the world beyond its rows and pull requests. */
export type FakeFiling = {
  /** The milestones of each repository, by `owner/name`; an `Error` is a refused read, and a repository the world holds none of has none. */
  milestones: Map<string, MilestoneRead[] | Error>;
  /** The milestone title of a row, by `owner/name#number`; a row with none is absent. */
  rowMilestones: Map<string, string>;
  /** The project items of a row with their value of the Roadmap field, by `owner/name#number`; an `Error` is a refused read, and a row the world holds none of is on no board. */
  roadmapItems: Map<string, RoadmapItemRead[] | Error>;
  /** The Roadmap field of each board, by `owner/boardNumber`; `null` is a board without the field, an `Error` a refused read, and a board the world holds nothing of cannot be read. */
  roadmapFields: Map<string, RoadmapFieldRead | null | Error>;
  /** The labels created in a repository other than the tracker's, as `owner/name:label`, and the arguments of every row filed from arguments. */
  labelsCreatedIn: string[];
  filed: string[][];
  /** The options set on board items, in order, and the rows whose board items were read (`owner/name#number`), in order. */
  optionsSet: { itemId: string; projectId: string; fieldId: string; optionId: string }[];
  roadmapReads: string[];
  /** What the list of the newest open rows prints instead of the rows (text that is not JSON, JSON that is not a list), or the error that read throws: absent, the rows the world holds. */
  openRowsAnswer?: string | Error;
};
