import type { Team } from "./tracker-writes.types.ts";

/** A label as the look-up reads it: whether it is a group, the team it belongs to (null for the workspace's) and the group it is in (null for none). */
export type FoundLabel = Readonly<{ id: string; name: string; isGroup: boolean; team: Readonly<{ id: string }> | null; parent: Readonly<{ name: string }> | null }>;

/** Linear's answer to the look-up of a label. */
export type TeamLabelsLookup = { issueLabels: { nodes: FoundLabel[] } };

/** A label named with its group, as `Group › Name`. */
export type GroupedName = Readonly<{ group: string; name: string }>;

/** The label text to find, and the team that must be able to use it. */
export type LabelSearch = Readonly<{ text: string; team: Team }>;
