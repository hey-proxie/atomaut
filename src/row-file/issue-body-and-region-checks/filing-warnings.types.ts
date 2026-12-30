import type { classifyCommand } from "../../acceptance-commands/acceptance-report-and-closure/command-line-checks.ts";
import type { unmetClosureRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";

/** The seams `malformedAcceptanceCommandWarning` is read with: the decider of what is a command. Absent, the real one. */
export type MalformedAcceptanceSeams = { classify?: typeof classifyCommand; };

/** The seams `regionClosureWarning` is read with: whether a Region file is here, and the closure walk. Absent, the real ones. */
export type RegionClosureSeams = {
  exists?: (path: string) => boolean;
  walk?: typeof unmetClosureRequirements;
};
