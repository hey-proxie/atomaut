import type { PaneRead } from "../../ticket-mode/pane-screen/pane-route.types.ts";
import type { PaneTail } from "../../ticket-mode/pane-screen/pool-pane-read.types.ts";

/** The source of a run's pane: the newest lines of its terminal, or null when the run has none. */
export type PaneTailSource = (key: string, lines: number) => Promise<PaneTail | null>;

/** What the `pane` tool answers as JSON: the read of the pane, without its text, and the lines it has. */
export type PaneReadAnswer = Omit<PaneRead, "text"> & { status: string; textLines: string[] };
