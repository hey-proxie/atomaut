import type { RowGroup } from "../settings/settings-model.types.ts";

/** The props of a concern's settings: the groups of its rows, in order. */
export type ConcernSettingsProps = Readonly<{ groups: readonly RowGroup[] }>;
