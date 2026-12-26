import type { PanePrompt } from "../pane-screen/safety-prompt.types.ts";

/**
 * What the pool remembers of the dialogs it read, by pool: the workspace of each run whose pane showed a dialog the board cannot classify on the last pass, by run name, and the dialogs whose text is logged already, by
 * run, workspace and first line.
 */
export type Seen = Readonly<{ last: Map<string, string>; logged: Set<string> }>;

/** A dialog the board cannot classify, as a pane prompt. */
export type UnrecognisedPrompt = Extract<PanePrompt, { kind: "unrecognised" }>;
