import type { runDrill } from "./reconstitution-drill.ts";

/** The report the drill returns for one checkout. */
export type Drill = ReturnType<typeof runDrill>;
/** A worker template block of the README's first messages: one text shared by several worker names. */
export type WorkerBlock = { kind: "worker"; names: string[]; text: string };
/** A first-message block of the README: one agent's own text, or the shared worker template. */
export type Block = { kind: "single"; agent: string; text: string } | WorkerBlock;
/** Reads a `--flag=value` option from the command line, or `undefined` when it is absent. */
export type FlagReader = (name: string) => string | undefined;
/** One line of the memory index: a memory's title and the hook that says what it is for. */
export type MemoryEntry = { title: string; hook: string };
/** The inputs of one agent's report: where its checkout is and what the drill found for it. */
export type AgentReportInput = { checkoutPath: string; agent: string; filePath: string; messages: Map<string, string>; memorySection: string };
