import type { RecordedGate } from "../board/board-gates.types.ts";
import type { FleetReading } from "../board-report/recorded-figure-sections.types.ts";

/** An authored achievement as the board reads it: the issue it cites, when it was last affirmed, and its claim. */
export type AchievementEntry = { issue?: unknown; at: string; boardClaim?: unknown; claim?: unknown; affirmed?: unknown; };

/** A finding about one authored achievement: its index in the list, its claim, and why it needs a look. */
export type AchievementFinding = { index: number; claim: string; why: string; };

/** The state and closing time of one cited issue. */
export type IssueState = { state: string; closedAt: string | null; };

/** The achievements to check, the state of the issues they cite, and the clock and freshness they are judged against. */
export type AchievementsInput = { achievements: AchievementEntry[]; issueState: Record<string, IssueState>; now?: number; staleAfterHours?: number; };

/** One achievement with the issue state it was checked against. */
export type EntryWithIssueState = { entry: AchievementEntry; index: number; claim: string; state: IssueState | undefined; };

/** One achievement with the state of its issues, and the clock and freshness it is judged against. */
export type EntryFindingInput = { entry: AchievementEntry; index: number; issueState: Record<string, IssueState>; now: number; staleAfterHours: number; };

/** One achievement with whether it is affirmed, and the clock and freshness it is judged against. */
export type StaleFindingInput = { entry: AchievementEntry; index: number; claim: string; isEntryAffirmed: boolean; now: number; staleAfterHours: number; };

/** An authored achievement as it is stored, with the text the document prints. A stored entry may lack any field. */
export type RecordedAchievement = AchievementEntry & { boardClaim?: string; claim?: string; evidence?: string; inBody?: boolean; issue?: number };

/** What docs/board/reported holds: `meta.json`'s figures and the entries of each kind. */
export type RecordedNumbers = { staleAfterHours?: number; gates?: RecordedGate[]; achievements?: RecordedAchievement[]; fleetHours?: FleetReading };
