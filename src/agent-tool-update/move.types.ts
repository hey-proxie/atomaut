import type { Dependencies, Plan } from "../agents/agent-tool-update.types.ts";
import type { Tool } from "./index.types.ts";

/** What a move left behind: the first error, or `null` when every tool installed, and the tools the move touched. */
export type MoveOutcome = { moveError: string | null, touched: Tool[] };

/** The options of installing one tool: the seams, the plan and the tool. */
export type InstallToolOptions = { dependencies: Dependencies; plan: Plan; tool: Tool };

/** The options of reading back the moved versions. */
export type MoveErrorOptions = { dependencies: Dependencies; toMove: Plan["toMove"]; target: Plan["target"]; };
