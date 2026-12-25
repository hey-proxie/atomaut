import { type Ticket, type Blocker, type Keywords } from "../ticket-source/source.ts";
import { type ParentTicket } from "./brief-sections.types.ts";
import { type StackBase } from "../board-view/pull-status-and-notes.ts";
import { type OverlapStackRecord } from "../board-view/overlap-stack.ts";
import { type MergedStep, type StepBase } from "../board-view/plan-steps.ts";
import { type Continues } from "../queue/queue-entries-and-outcomes.ts";
import { type TicketRead } from "../ticket-source/ticket-read.ts";
import { type CommentsRead } from "../ticket-source/ticket-comments.ts";
import { type Finding, type OpenedPull } from "../brief-text/brief-ticket-text.ts";
import { type KeptClosedWork } from "../brief-text/closed-work-account.ts";
import { type ReleasedWait } from "../queue/queue-blocker-wait.ts";
import { type RepoLessons as RepositoryLessons } from "../retro/lessons-brief.ts";

/** The inputs of the work brief of one ticket. */
export type WorkBriefInputs = {
  ticket: Ticket; folder: string; ticketDir: string; attachments: readonly string[]; parent?: ParentTicket | null; blockers?: readonly Blocker[];
  stackedOn?: readonly StackBase[]; overlapStack?: OverlapStackRecord; steps?: readonly MergedStep[]; continues?: Continues; stepBase?: StepBase; clones: Readonly<Record<string, string>>; worktreeCommand: string; prOpenCommand: string; notes?: string;
  connectors?: readonly string[]; planned?: boolean; drafts?: boolean; designTools?: boolean; capture?: boolean; prReview?: string | null; keywords?: Keywords; repo?: string | null; unpushable?: Readonly<Record<string, string>>;
  read?: TicketRead; comments?: CommentsRead; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; numberedSteps?: boolean; opened?: readonly OpenedPull[]; held?: string; released?: readonly ReleasedWait[];
  lost?: number;
  replaced?: string;
  localReviewCommand?: string;
  lessons?: readonly RepositoryLessons[];
};

/** Whether the ticket was planned. */
export type PlanState = { planned: boolean; };
