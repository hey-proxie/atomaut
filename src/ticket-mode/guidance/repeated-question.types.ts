import type { Decision, DecisionContext, GuidanceRequest, GuidanceSource, Unused } from "./guidance.types.ts";

/** What a repeated question is looked up with. `about` is the ticket's text, where a decision's scoped path may be named. */
export type RepeatedAsk = Pick<GuidanceRequest, "clones" | "repos" | "log"> & DecisionContext & Readonly<{ question: string; about: string; sourceOf?: (clone: string, log: GuidanceRequest["log"]) => Promise<GuidanceSource | null> }>;

/** A decision in force that asks the question: how much of the two questions' words are shared, and the file's address when there is one. */
export type Match = Readonly<{ decision: Decision; share: number; url?: string }>;

/** What the decisions say to a question. */
export type Repeated = Readonly<{ kind: "answered"; match: Match }> | Readonly<{ kind: "unusable"; unused: readonly Unused[] }> | Readonly<{ kind: "none" }>;

/** One repository's decisions that ask the question: those in force, and those that are not, with why. */
export type Matches = Readonly<{ usable: readonly Match[]; unused: readonly Unused[] }>;

/** What a test asks: the guidance held, and what it changes of the question. */
export type Asked = [Readonly<Record<string, string>>, Partial<RepeatedAsk>?];
