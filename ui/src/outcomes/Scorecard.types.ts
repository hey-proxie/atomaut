import type { RetroAnswer, Scorecard, ScorecardFigure } from "../api/types.ts";
import type { Poll } from "../api/use-poll.types.ts";

export type ScorecardAttemptProps = Readonly<{ onRetry: () => void }>;

export type ScorecardReadProps = ScorecardAttemptProps & Readonly<{ query: string; isShortened: boolean }>;

export type ScorecardViewProps = ScorecardAttemptProps & Readonly<{ view: Poll<RetroAnswer>; isShortened: boolean }>;

export type ScorecardFailedProps = Readonly<{ refusal: string | null; onRetry: () => void }>;

export type ScorecardBodyProps = Readonly<{ scorecard: Scorecard; since: number; until: number; isShortened: boolean }>;

export type RepositoryPickerProps = Readonly<{ scorecard: Scorecard; chosen: string; onChoose: (repository: string) => void }>;

export type ScorecardTableProps = Readonly<{ figures: readonly ScorecardFigure[] }>;

export type ScorecardPeriodProps = Readonly<{ since: number; until: number; isShortened: boolean }>;

export type ScorecardValueProps = Readonly<{ value: string; isEstimate: boolean }>;

export type ScorecardRowProps = Readonly<{ figure: ScorecardFigure }>;
