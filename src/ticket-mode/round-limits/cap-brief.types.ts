import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { PullRequest } from "../queue/queue-entries-and-outcomes.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";

/** What the planner reads of the run's rounds and its open blockers, as the board holds them. */
export type CapFacts = Readonly<{ rounds: readonly string[]; blockers: readonly string[]; asked: number }>;

/** The folders of an amended plan: where its files were downloaded, the plan folder, and whether the machine attaches plans. */
export type AmendedPlanFolders = Readonly<{ takesPlans: boolean; pathsDirectory: string; planDir: string }>;

/** What the cap brief is written from: the plan's and the run's folders, the tickets and pull requests, and the planner's facts. */
export type CapPlanBriefInput = {
  ticket: Ticket; folder: string; ticketDir: string; planDir: string; pathsDirectory: string; planNames: readonly string[]; prs: readonly PullRequest[]; feedback: string; facts: CapFacts;
  notes?: string; connectors?: readonly string[]; read?: TicketRead; takesPlans?: boolean;
};

/** The folders and counts the cap brief's "what to do" section is written from. */
export type WhatToDoInput = Readonly<{ folder: string; ticketDir: string; pathsDirectory: string; planDir: string; takesPlans: boolean; asked: number }>;

