/** The spec lint's refusals in a window: the distinct rows, the refusals in all, and the refusals by field. */
export type SpecLintRefusalReading = { rows: number; total: number; byField: Record<string, number> };

/**
 * The emergency-priority lines in a window (a11ign#5032, agent-org#990): `emergency-priority-used` is a label the gate HONOURED and `emergency-priority-not-honoured` is a misuse. The gate writes one line per row and incident, so a DISTINCT ref is one use or one misuse, however many lines carry it.
 */
export type EmergencyPriorityReading = { used: number; notHonoured: number };
