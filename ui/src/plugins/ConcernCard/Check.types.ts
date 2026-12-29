import type { CheckRow } from "../plugins-model.types.ts";

/** The props of one check of a plugin. */
export type CheckProps = Readonly<{ row: CheckRow }>;
