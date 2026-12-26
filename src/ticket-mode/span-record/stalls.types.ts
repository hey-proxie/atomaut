import type { RunFigures } from "../instance-health/health-figures.types.ts";

/** The run figures a test's board reads at a reading time. */
export type FiguresAt = (at: number) => RunFigures;
