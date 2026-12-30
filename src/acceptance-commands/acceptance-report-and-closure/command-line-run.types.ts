import type { JobCapabilities } from "../command-classes-and-declarations/result-and-capability.types.ts";

/** The options of one line's run: the same as a section's, without the evidence the section reads. */
export type LineRunOptions = {
  prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
  commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
  handRun?: string;
};

/** What one command's run reports: its line, whether it ran, whether it was a declared hand-run, and whether it passes. */
export type CommandResult = { line: string; ok: boolean; executed: boolean; handRun?: boolean; };
