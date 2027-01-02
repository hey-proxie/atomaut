import type { Blocker, Keywords, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { OverlapStackRecord } from "../board-view/file-holds/overlap-stack.types.ts";
import type { StackBase } from "../board-view/pull-status-and-notes/blocker-stacking.types.ts";
import type { MergedStep, StepBase } from "../board-view/steps/plan-steps.types.ts";
import type { Finding, OpenedPull } from "../brief-text/brief-ticket-text.types.ts";
import type { KeptClosedWork } from "../brief-text/closed-work-account.types.ts";
import { type Continues } from "../queue/queue-entries-and-outcomes.ts";
import type { ReleasedWait } from "../queue/waits/queue-blocker-wait.types.ts";
import type { RepositoryLessons } from "../retro/lessons-brief.types.ts";
import type { CommentsRead } from "../ticket-source/ticket-comments.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { ParentTicket } from "./brief-sections.types.ts";

/** The inputs of the work brief of one ticket. */
export type WorkBriefInputs = {
  ticket: Ticket; folder: string; ticketDir: string; attachments: readonly string[]; parent?: ParentTicket; blockers?: readonly Blocker[];
  stackedOn?: readonly StackBase[]; overlapStack?: OverlapStackRecord; steps?: readonly MergedStep[]; continues?: Continues; stepBase?: StepBase; clones: Readonly<Record<string, string>>; worktreeCommand: string; prOpenCommand: string; notes?: string;
  connectors?: readonly string[]; planned?: boolean; drafts?: boolean; designTools?: boolean; capture?: boolean; prReview?: string; keywords?: Keywords; repo?: string; unpushable?: Readonly<Record<string, string>>;
  read?: TicketRead; comments?: CommentsRead; findings?: readonly Finding[]; closed?: readonly KeptClosedWork[]; numberedSteps?: boolean; opened?: readonly OpenedPull[]; held?: string; released?: readonly ReleasedWait[];
  lost?: number;
  replaced?: string;
  localReviewCommand?: string;
  lessons?: readonly RepositoryLessons[];
  /** The section on the competition this run had, empty when it had none. */
  competition?: string;
  /** The project guidance section, empty when the repositories have none. */
  guidance?: string;
};

/** Whether the ticket was planned. */
export type PlanState = { planned: boolean; };
