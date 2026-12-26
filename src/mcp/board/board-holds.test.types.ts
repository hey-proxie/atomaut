/** The items the needs_attention tool answers in JSON, each with the fields a test reads. */
export type AttentionItems = Readonly<{ items: Readonly<{ kind: string; reason: string; since: number | null; act: string }>[] }>;
