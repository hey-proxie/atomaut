import type { ViewConnection } from "../../api/types.ts";

/** The row beneath the callout's words on the Ready, Publishing and Published boards: the publish run's terminal while it posts, the pull request a person merges, the posted message, and what the board says of merging. */
export type MergeRow = Readonly<{ terminalHref: string | null; open: Readonly<{ href: string; label: string }> | null; messageHref: string | null; note: string }>;

/** What the page knows of the machine that decides the merge row: whether it has a publisher, the terminal it names and the instance the links open on. */
export type MergeMachine = Readonly<{ publishes: boolean; terminal: string | null; connection: ViewConnection | null }>;

/** The pull request a person merges on the Ready board: its link and the label it is drawn with. */
export type ReadyPull = Readonly<{ href: string; label: string }>;
