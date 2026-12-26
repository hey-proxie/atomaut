/** The parts a declaration refusal is made of: the field it is about, why, the declaration's name, and the error that caused it, if any. */
export type DeclarationRefusalParts = { field: string, reason: string, source: string, options?: { cause?: unknown; } };

/** Where a declaration field is: the object that holds it, its name, its path, and the declaration's name for a refusal. */
export type FieldLocation = { holder: Record<string, unknown>, name: string, path: string, source: string };
