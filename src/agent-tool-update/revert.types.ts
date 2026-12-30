import type { Dependencies } from "../agents/agent-tool-update.types.ts";
import type { Tool, Versions } from "./index.types.ts";

/** What the revert read back found: the reverts the installer refused, and the tools that still do not read their old version. */
export type RevertReadBack = { refused: string[], still: string[] };

/** The options of reverting one tool: the seams, the tool and the versions the run started from. */
export type RevertToolOptions = { dependencies: Dependencies; tool: Tool; before: Versions };

/** The options of the read back after a revert: the seams, the touched tools, the versions the run started from and the reverts refused. */
export type StillAfterRevertOptions = { dependencies: Dependencies; touched: readonly Tool[]; before: Versions; refused: string[] };
