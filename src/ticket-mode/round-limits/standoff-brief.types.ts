import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { PullRequest } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** The ticket and the read of it that a stand-off round's heading is written from. */
export type StandoffHeadingInput = Readonly<{ ticket: Ticket; read?: TicketRead }>;

/** The pull request list, the feedback and the plan a stand-off round's facts are written from. */
export type StandoffFactsInput = Readonly<{ list: string; feedback: string; plan: string }>;

/** The folders and the plan a stand-off round's decision steps are written from. */
export type DecisionStepsInput = Readonly<{ folder: string; ticketDir: string; pathsDirectory: string; planDir: string; takesPlans: boolean }>;

/** The connectors, notes and ticket folder that a machine's notes are written from. */
export type MachineNotesInput = Readonly<{ connectors: readonly string[]; notes?: string; ticketDir: string }>;

/** What a stand-off round's plan brief is written from. */
export type StandoffPlanBriefInput = {
  ticket: Ticket; folder: string; ticketDir: string; planDir: string; pathsDirectory: string; planNames: readonly string[]; prs: readonly PullRequest[]; feedback: string;
  notes?: string; connectors?: readonly string[]; read?: TicketRead; takesPlans?: boolean;
};
