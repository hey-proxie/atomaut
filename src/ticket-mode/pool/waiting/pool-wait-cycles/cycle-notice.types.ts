import type { WaitCycle, WaitEdge } from "../../../board-view/waits/wait-cycles.types.ts";

/** What a release of a cycle's runs did to it: the released runs, and the runs still unfinished. */
export type Outcome = Readonly<{ released: ReadonlySet<string>; remains: boolean }>;

/** Who is left to break a cycle: no one, the planner or a person. */
export type Left = "none" | "planner" | "person";

/** The parts a cycle's notice is written from: the cycle, what its release did, who is left, the edges lifted and the seat. */
export type NoticeParts = Readonly<{ cycle: WaitCycle; outcome: Outcome; left: Left; lifted: readonly WaitEdge[]; seat: string | null }>;

/** The parts that say who is left to break a cycle: the cycle, what its release did and the edges lifted. */
export type LeftParts = Readonly<{ cycle: WaitCycle; outcome: Outcome; lifted: readonly WaitEdge[] }>;
