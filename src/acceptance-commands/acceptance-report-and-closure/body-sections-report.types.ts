import type { JobCapabilities, Section } from "../command-classes-and-declarations/result-and-capability.types.ts";

/** The seams a body's acceptance and refutation read: whether a token is an executable, and the job's capabilities. */
export type ReportDependencies = { commandExists?: (token: string) => boolean; capabilities?: JobCapabilities; };

/** A section that is missing or duplicated, as the section reader returns it. */
export type MissingOrDuplicateSection = Extract<Section, { kind: "missing" | "duplicate" }>;

/** Every occurrence of a duplicated section: where each one sits, and its raw text. */
export type SectionOccurrences = { occurrences: { line: number; text: string; }[]; };
