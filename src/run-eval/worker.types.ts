import type { Keywords, Ticket } from "../plugins/contracts/tracker-records.types.ts";
import type { TranscriptUsage } from "../ticket-mode/outcomes/jsonl-records.types.ts";
import type { RepositoryLessons } from "../ticket-mode/retro/lessons-brief.types.ts";
import type { ParentTicket } from "../ticket-mode/worker-files/worker-files.ts";

/**
 * What the host says about how its workers behave, read from its host file. `localReview` is `tickets.localReview`: the brief asks for a review of the local diff before the pull
 * request opens. `lessons` are the lessons its briefs carry (`hostLessons`): every repository's while `tickets.lessons` is on,
 * none while it is off.
 */
export type HostBrief = Readonly<{ notes?: string; plugins: readonly string[]; drafts: boolean; prReview: string | null; localReview: boolean; lessons: readonly RepositoryLessons[]; keywords: Keywords; binDir: string }>;

/** Where the eval's worker works: its folder (the cwd), the ticket's directory (brief and attachments), the clones by name and the stand-ins' directory. */
export type Place = Readonly<{ folder: string; ticketDir: string; clones: Readonly<Record<string, string>>; standIns: string }>;

/** What a host's lessons are read for: whether they are on, the state folder they are kept in and the logger. */
export type HostLessonsOptions = Readonly<{ on: boolean; stateDir: string; log: (line: string) => void }>;

/** What an eval's worker brief is made from: its ticket, attachments, parent ticket, place, host settings, repository and time. */
export type EvalBriefOptions = {
  ticket: Ticket; attachments: readonly string[]; parent: ParentTicket | null; place: Place; host: HostBrief; repo: string; now: number;
};

/** What an eval's worker settings are made from: its model, place and host settings. */
export type EvalSettingsOptions = { model: string; place: Place; host: HostBrief };

/** What an eval worker's arguments are made from: its name, model, effort and ticket directory. */
export type WorkerArgumentsOptions = { name: string; model: string; effort: string; ticketDir: string };

/** The usage a worker's result reports: its per-model usage, and its usage as a whole. */
export type ResultUsage = { modelUsage?: Record<string, Record<string, number>>; usage?: TranscriptUsage };
