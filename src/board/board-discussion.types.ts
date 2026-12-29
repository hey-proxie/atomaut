import type { readFileSync } from "node:fs";

import type { GhRun } from "../board-data/checkout-commands.types.ts";

/** The input of publishing an edition: the date, the document's body, and the gh call it is posted through. */
export type PublishEditionInput = { day: string; body: string; run?: GhRun; };

/** What publishing an edition did: the edition's URL, and whether it was created or updated. */
export type EditionPublication = { url: string; action: "created" | "updated"; };

/** The input of finding a date's edition: the date, and the gh call it is read through. */
export type EditionDayInput = { day: string; run?: GhRun; };

/** The input of asking whether an edition exists: the date, the gh call, and where a warning goes. */
export type EditionExistsInput = EditionDayInput & { warn?: (line: string) => void; };

/** A category of the discussions, as the edition's category is found by its slug. */
export type CategoryNode = { id: string; slug: string; };

/** A discussion of the edition category, as its title is matched against an edition's. */
export type EditionNode = { id: string; title: string; url: string; };

/** The input of the scheduled-run check: whether the outside home is on, and the environment the run's event is read from. */
export type ScheduledRunInput = { on: boolean; env?: Record<string, string | undefined>; };

/** The seams the outside-board switch is read through; a test replaces them. */
export type OutsideBoardReaders = { path?: string; diagnostic?: (line: string) => void; read?: typeof readFileSync; };
