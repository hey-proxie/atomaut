/** One ticket of a set. */
export type EvalEntry = Readonly<{ repo: string; ticket: string; baseSha: string; mergedPr: number; test?: string }>;

/** How one field of a set entry is checked: whether a value is valid, and what the refusal says it must be. */
export type FieldRule = { valid: (value: unknown) => boolean; wants: string };
