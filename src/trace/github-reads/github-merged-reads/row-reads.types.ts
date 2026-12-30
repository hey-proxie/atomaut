/**
 * The types of `row-reads.ts`.
 */

import type { ProjectDeclaration } from "../../../project/project-config.types.ts";
import type { Gh } from "../github-events.types.ts";

/** The inputs of reading when the packages' moves closed: the rows' repository, the code the packages are declared in, and the reader. */
export type MovesInput = { rowRepo: string; code: readonly { repo: string }[]; gh: Gh; };

/** The inputs of reading the tracker of each merged row: the rows, their repository, the project's declaration, and the reader. */
export type TrackersInput = { rows: number[]; rowRepo: string; declaration: ProjectDeclaration; gh: Gh; };
