export type CapFileFields = { decision?: unknown; reason?: unknown; ticket?: unknown };

/** A read of a cap decision file: its parsed fields. */
export type CapFileRead = { value: CapFileFields };
