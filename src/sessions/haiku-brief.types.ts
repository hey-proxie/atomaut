/** The seams of the tail: whether the brief is on. */
export type HaikuBriefSeams = { enabled?: () => boolean };

/** The options of `haikuBriefTail`: the model the seat was started with, and the flag reader a test hands in. */
export type HaikuBriefTailOptions = HaikuBriefSeams & { model?: string | null | undefined };
/** The host declaration's path, and how it is read and a line is logged. */
export type HaikuBriefFileSeams = { path?: string; read?: (path: string) => string; log?: (line: string) => void };
/** Writes one line of diagnostic text. */
export type LogLine = (line: string) => void;
/** Reads a host declaration's text by its path. */
export type DeclarationReader = (path: string) => string;

/** The haiku-brief section of the workers declaration, which may be absent. */
export type HostHaikuBriefSection = { haikuBrief?: unknown };

/** The workers a host file declares, as read; anything else is not a list of workers. */
export type HostWorkersSection = { workers?: unknown };
