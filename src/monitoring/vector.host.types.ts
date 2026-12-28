/** A line the console sink of a test Vector writes, as JSON: its message and its level. */
export type ConsoleLine = { message: string; level: string };

/** A transform of the rendered configuration that has a VRL source. */
export type SourcedTransform = { source: string };

/** The parts of the rendered Vector configuration the tests read: its sources, transforms, sinks and tests. */
export type RenderedConfig = { sources: Record<string, Record<string, unknown>>; transforms: Record<string, unknown>; sinks: unknown; tests?: unknown };

/** A gauge as Vector writes it to the console. */
export type GaugeLine = { namespace: string; name: string; tags: { host: string }; gauge: { value: number } };
