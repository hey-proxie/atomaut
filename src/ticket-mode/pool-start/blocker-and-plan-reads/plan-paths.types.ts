/** The paths a plan declares, and the paths of each of its steps. */
export type PlanPaths = { paths: string[]; stepPaths: Record<string, string[]> };
