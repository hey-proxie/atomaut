/** The spec lint's refusals in a window: the distinct rows, the refusals in all, and the refusals by field. */
export type SpecLintRefusalReading = { rows: number; total: number; byField: Record<string, number> };
