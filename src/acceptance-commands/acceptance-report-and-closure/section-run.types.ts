import type { JobCapabilities } from "../command-classes-and-declarations/result-and-capability.types.ts";

/** The options of a section's run: its prefix, what passes, the seams, and the body's declarations. */
export type SectionRunOptions = {
  prefix: "ACCEPTANCE" | "REFUTATION"; isPass: (code: number) => boolean;
  commandExists?: (token: string) => boolean; capabilities?: JobCapabilities;
  handRun?: string; handRunEvidence?: string;
};

/** The options of a hand-run report: the section it belongs to, and the pasted evidence, if any. */
export type HandRunReportOptions = { prefix: "ACCEPTANCE" | "REFUTATION"; handRunEvidence?: string; };
