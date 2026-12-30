import type { HerdrRunner } from "../index.types.ts";

/** The scratch workspace a smoke start made, once herdr has named it. */
export type ScratchWorkspace = { workspace?: string };

/** The outcome of starting a seat in a scratch pane: whether it started, and why not when it did not. */
export type StartOutcome = { started: boolean; why?: string };

/** The options of opening a scratch pane: the herdr runner, the names, the product, the start arguments, and where the workspace is noted. */
export type OpenScratchPaneOptions = { herdr: HerdrRunner; name: string; product: string; startArguments: string[]; noteWorkspace: (workspace: string | undefined) => void };

/** The options of starting a seat in a scratch pane: the herdr runner, the names, the product, the pane and the start arguments. */
export type StartScratchOptions = { herdr: HerdrRunner; name: string; product: string; pane: string; startArguments: string[] };

/** The options of closing a scratch workspace: the herdr runner and the workspace's id. */
export type CloseWorkspaceOptions = { herdr: HerdrRunner; workspace: string };
