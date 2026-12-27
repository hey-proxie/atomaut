/** The types of toolchain-and-rebuild-checks.ts. */
import type { ToolchainGate } from "../pull-request-spawn-orders/spawn-seams.types.ts";
import type { GhCommandRunner } from "./spawn-claimability-and-refusals.types.ts";

/** The seams the toolchain check goes through: whether a path exists, and what the claim reported doing to the tree. */
export type WorktreeToolchainOptions = { exists?: (path: string) => boolean; install?: string };

/** The inputs of writing a toolchain refusal on its row: the order, the reason, and the seams of the write. */
export type ToolchainRefusalInput = { order: Parameters<ToolchainGate["refused"]>[0]; reason: Parameters<ToolchainGate["refused"]>[1]; run: GhCommandRunner; post: GhCommandRunner; warn: (line: string) => void };

/** The inputs of commenting a toolchain refusal on its row once per cause. */
export type ToolchainCommentInput = { number: number; marker: string; reason: string; run: GhCommandRunner; post: GhCommandRunner };
