/** A tracker of the project: the repository its rows are filed in, and its board. */
export type { Tracker } from "../project/project-config.types.ts";

/** The switches `fileRefusalReason` is given. */
export interface FileRefusalOptions {
  specBlock?: boolean;
}
