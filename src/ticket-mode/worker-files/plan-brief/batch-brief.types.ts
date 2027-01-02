import type { HeldClaim } from "../../plan-claims/path-claims.types.ts";
import type { RepositoryLessons } from "../../retro/lessons-brief.types.ts";
import type { BatchTicket } from "../plan-brief.types.ts";

/** The inputs of the planning brief of a batch of tickets. */
export type BatchBriefInputs = {
  tickets: readonly BatchTicket[]; runDir: string; planDir: string; clones: Readonly<Record<string, string>>; uncloned?: readonly string[]; run: string; notes?: string; connectors?: readonly string[]; claims?: readonly HeldClaim[];
  lessons?: readonly RepositoryLessons[];
  /** Set while this board can build a ticket twice: a plan may then ask for it. */
  competitive?: boolean;
  /** The project guidance section, empty when the repositories have none. */
  guidance?: string;
};
