import type { cutFigures, rowFigures } from "./row-figures.ts";
import type { MergedRow, Move } from "./index.types.ts";

/** What `moveOfWeek` reads for one move and one week. */
export type MoveOfWeekInput = { move: Move; start: number; rows: ReturnType<typeof rowFigures>[]; merged: MergedRow[]; rowRepo: string; pullPaths: Map<string, string[]>; held: Parameters<typeof cutFigures>[1]; };

/** The package that left the repository, and the changed paths of each pull request, which `placement` reads. */
export type PlacementOptions = { move: Move; pullPaths: Map<string, string[]>; };
