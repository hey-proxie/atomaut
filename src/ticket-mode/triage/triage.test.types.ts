/**
 * Types of the triage tests' fakes.
 */
import type { Group, Seams } from "./triage.types.ts";

/** What a faked session was started with. */
export type Started = { cwd: string; tools: string; connectors: string; input: string };

/** What a probed session answers, given the two markers. */
export type Answering = (inside: string, outside: string) => string;

export type Fakes = Partial<Seams> & Readonly<{ verdicts?: readonly unknown[]; groups?: readonly Group[] }>;

export type Faked = Readonly<{ seams: Seams; asked: { laidOut: string[]; removed: string[]; judged: string[]; grouped: string[]; read: string[] } }>;
