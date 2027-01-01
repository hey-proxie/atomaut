import type { RetroAnswer, Scorecard, ScorecardFigure } from "../api/types.ts";
import type { Poll, PollState } from "../api/use-poll.types.ts";
import type { ScorecardAsked } from "./scorecard-model.types.ts";

/** The props of the section: its read is held back while `pageState` says the page's own is still out. */
export type ScorecardSectionProps = Readonly<{ pageState: PollState }>;

export type ScorecardReadProps = ScorecardSectionProps & Readonly<{ asked: ScorecardAsked & Readonly<{ query: string }> }>;

export type ScorecardViewProps = Readonly<{ view: Poll<RetroAnswer>; isShortened: boolean }>;

export type ScorecardFailedProps = Readonly<{ refusal: string | null; onRetry: () => void }>;

export type ScorecardBodyProps = Readonly<{ scorecard: Scorecard; since: number; until: number; isShortened: boolean }>;

export type RepositoryPickerProps = Readonly<{ scorecard: Scorecard; chosen: string; onChoose: (repository: string) => void }>;

export type ScorecardTableProps = Readonly<{ figures: readonly ScorecardFigure[] }>;

export type ScorecardPeriodProps = Readonly<{ since: number; until: number; isShortened: boolean }>;

export type ScorecardValueProps = Readonly<{ value: string; isEstimate: boolean }>;

export type ScorecardRowProps = Readonly<{ figure: ScorecardFigure }>;
