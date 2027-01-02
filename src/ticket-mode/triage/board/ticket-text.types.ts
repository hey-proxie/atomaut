/** Types of `ticket-text.ts`. */
import type { Group, Importance } from "../triage.types.ts";
import type { Standing } from "./standing.types.ts";

/** The text a run of notes is sent as. */
export type TextOf = (run: readonly Standing[]) => string;

/** Notes cut into runs one call takes each, and those too long to go alone. */
export type Cut = Readonly<{ runs: Standing[][]; tooLong: Standing[] }>;

export type TextAsk = Readonly<{ group: Group; members: readonly Standing[]; runAt: number }>;

/** One ticket the board sets out to file: what `file_ticket` is sent, and whether the ticket is then queued. */
export type Part = Readonly<{ title: string; description: string; ids: readonly string[]; repository: string; importance: Importance; serves: boolean }>;

export type Parted = Readonly<{ parts: readonly Part[]; tooLong: readonly Standing[] }>;
