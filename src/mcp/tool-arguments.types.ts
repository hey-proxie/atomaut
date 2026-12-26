/**
 * The arguments of one tool call. A client may send anything, whatever the schema says, so each tool reads its arguments through the checks in tool-arguments.ts. A check that fails throws a sentence naming the argument, and the transport answers a throw as the tool's refusal.
 */
export type Arguments = Readonly<Record<string, unknown>>;

/** A type check for one argument, with the words that name the type in the refusal when it fails. */
export type OptionalCheck<T> = { check: (value: unknown) => value is T; what: string };

/** The part of a tool's input schema that the tests read: the names a call must give. */
export type SchemaWithRequired = Readonly<{ required?: string[] }>;

/** A tool's input schema as a test reads the types of its properties. */
export type SchemaWithProperties = { properties: Record<string, { type?: unknown }> };
