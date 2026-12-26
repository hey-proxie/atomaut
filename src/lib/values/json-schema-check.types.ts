/** A JSON schema as far as `checkAgainstSchema` reads one: type, enum, const, required, properties, items, additionalProperties. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** One case of the schema check's own test: a schema, a value that passes it, one that fails it, and the problem it names. */
export type Case = Readonly<{ name: string; schema: JsonSchema; passes: unknown; fails: unknown; problem: string }>;
