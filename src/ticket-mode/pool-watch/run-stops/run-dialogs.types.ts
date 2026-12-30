import type { PanePrompt } from "../../pane-screen/safety-prompt.types.ts";
import type { PaneRead } from "../../pool-resume/pool-decline.types.ts";

/** What a running run's pane read: the read itself or null, and the dialog in it or null. `lane` is set on a resume menu the board could not answer, which waits for a person. */
export type RunDialogs = { read: PaneRead | null; prompt: PanePrompt | null; lane?: true };

/** How a pane was seen: its status, and whether its agent may sit on a dialog. */
export type SeenPane = Readonly<{ seen: string; sitting: boolean }>;

/** What a pane showed: the read, and the dialog in it, each null when there is none. */
export type ShownPane = { read: PaneRead | null; shown: PanePrompt | null };
