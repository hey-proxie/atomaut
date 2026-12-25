import type { PaneRead } from "../pool-resume/pool-decline.ts";
import type { PanePrompt } from "../pane-screen/safety-prompt.ts";

/** What a running run's pane read: the read itself or null, and the dialog in it or null. */
export type RunDialogs = { read: PaneRead | null; prompt: PanePrompt | null };
