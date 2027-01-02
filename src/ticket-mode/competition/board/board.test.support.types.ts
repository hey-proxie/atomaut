/** Types of the board fixture for competitions. */
import type { CompetitiveSettings } from "../../settings/index.types.ts";
import type { StageLaunch, StageProcess } from "./board.types.ts";

export type FakeStage = Readonly<{ stage: { -readonly [Name in keyof StageProcess]: StageProcess[Name] }; launches: StageLaunch[]; stopped: string[]; live: Set<string> }>;

export type BoardGiven = Readonly<{ keys?: readonly string[]; asking?: readonly string[]; max?: number; setting?: CompetitiveSettings | undefined; isAbsent?: true }>;

/** What of a board says which workers were started. */
export type HerdrRecorded = Readonly<{ fakeHerdr: Readonly<{ calls: readonly string[][] }> }>;

/** The setting a board reads, which a test changes. */
export type SettingsHeld = { current: CompetitiveSettings | undefined };

/** Whether a planner is expected to be offered the strategy line. */
export type Offered = Readonly<{ isOffered: boolean }>;

/** What of a board says where its briefs are. */
export type BriefedBoard = Readonly<{ settings: Readonly<{ stateDir: string }> }>;
