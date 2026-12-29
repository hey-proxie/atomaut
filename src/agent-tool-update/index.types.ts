import type { TOOLS } from "./host-seams/tool-names.ts";

/** One of the three tools the command moves. */
export type Tool = (typeof TOOLS)[number];

/** The version each tool is at. */
export type Versions = Record<Tool, string>;

/** The kind of seat a smoke starts: a reviewer (Codex) or a worker (Claude Code). */
export type SmokeKind = "reviewer" | "worker";

/** One smoke: the kind of seat it starts, the product that seat runs, and the tools it exercises. */
export type SmokeEntry = { kind: SmokeKind; product: "codex" | "claude"; tools: readonly Tool[] };

/**
 * What the seam saw. `opened: false` is a scratch pane that could not be made (herdr unreachable), which proves nothing either way. `started: false` is an agent that did not
 * reach readiness inside the bound, with whatever the pane said. `pane: null` is a pane that could not be read after a start that reported ready.
 */
export type SmokeRaw = { opened: false, why: string } | { opened: true, started: boolean, pane: string | null, why?: string };

/** Runs `herdr` with its arguments and returns its output. */
export type HerdrRunner = (commandArguments: string[]) => string;

/** Runs a program with its arguments, and an optional timeout, and returns its output. */
export type ProgramRunner = (program: string, commandArguments: string[], timeout?: number) => string;
