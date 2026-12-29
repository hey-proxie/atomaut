/** A step of a job as the Actions API lists it, as far as its progress is read from it. */
export type Step = Readonly<{ name?: unknown; status?: unknown; conclusion?: unknown; completed_at?: unknown }>;
