import type { CommandRunner, SeatCountsReader } from "./index.types.ts";
import type { AccountLimit } from "../accounts/account-limit.ts";
import type { Caps } from "../routes/engineer-escalation.types.ts";
import type { Escalation } from "./ci-class-and-spares.types.ts";
import type { LaunchFacts } from "../ticket-mode/seat-prompt/delivered-text.types.ts";

/** The evidence a Haiku-default start moves up on beyond the caps: the flag, and whether a session's transcript ends in a refusal. */
export type HaikuDefaultEvidence = { on?: boolean; refused?: (label: string) => boolean };

/** What {@link performEscalations} needs from the host, every one a seam so the whole of it is tested without one. */
export type EscalationDependencies = {
  run: CommandRunner; gh: CommandRunner; post: CommandRunner; ledgerPath: string; worktreesDir: string;
  env?: Record<string, string>; now?: () => number; sleep?: (ms: number) => void; launch?: LaunchFacts; warn?: (line: string) => void;
};

/** The options of {@link performEscalations}: the host's seams, the counts of each seat, the Haiku evidence and the account's pause. */
export type PerformEscalationsDependencies = EscalationDependencies & { counts?: SeatCountsReader; haikuDefault?: HaikuDefaultEvidence; accountPause?: AccountLimit; };

/** The lines a restart pass wrote, and the seats it busied. */
export type EscalationLines = { lines: string[]; busied: string[]; };

/** The claim-orders record as read, or the failure that stopped the read. */
export type ClaimOrdersRead = { text: string; } | { failure: string; };

/** The outcome of one restart: the line it wrote, and whether the seat was restarted. */
export type RestartOutcome = { line: string; restarted: boolean; };

/** A failure to close a row, as the close call gave it. */
export type CloseFailure = { err: unknown; };

/** The input of a row comment: the row, what was said, and the seams that post it. */
export type CommentOnRowInput = { row: number; said: string; dependencies: Pick<EscalationDependencies, "post" | "warn">; };

/** The claim a row carries: its title, its branch and its worktree. */
export type EscalatedClaim = { title: string; branch: string; worktree: string; };

/** The input of a restart on Sonnet: the escalation, its claim, what was said, the seams and the spawn environment. */
export type StartOnSonnetInput = { escalation: Escalation; claim: EscalatedClaim | null; said: string; dependencies: EscalationDependencies; env: Record<string, string>; };

/** The input of one escalation start: the record, the session and row, the counts, the Haiku evidence and the caps. */
export type EscalationStart = { recordText: string; session: string; row: number; counts: SeatCountsReader; haikuDefault: HaikuDefaultEvidence; caps: Caps; };

/** The options of {@link escalationsNow}: the counts of each seat and the Haiku evidence. */
export type EscalationsNowOptions = { counts: SeatCountsReader; haikuDefault?: HaikuDefaultEvidence; };
