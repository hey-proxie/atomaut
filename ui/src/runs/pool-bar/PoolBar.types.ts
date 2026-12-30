import type { CiWeeksView, FlakesView, InterventionsView, QueueView } from "../../api/types.ts";
import type { Pool } from "../../settings/live-controls/use-pool.types.ts";
import type { poolOf, poolWords } from "../runs-model.ts";
import type { useCiWeeks } from "./use-ci-weeks.ts";
import type { useFlakes } from "./use-flakes.ts";
import type { useHealth } from "./use-health.ts";

/** The props of the worker pool bar: the queue whose numbers it shows, the pool and its pause state, and whether the pause button is off. */
export type PoolBarProps = Readonly<{ queue: QueueView; pool: Pool; disabled: boolean }>;

/** The words of the pool bar, as the pool's pause state words them. */
export type PoolWords = ReturnType<typeof poolWords>;

/** The props of the pool bar's title: the words it shows. */
export type PoolTitleProps = Readonly<{ words: PoolWords }>;

/** The props of the pool's slots and notes: the queue they are read from. */
export type PoolSlotsProps = Readonly<{ queue: QueueView }>;

/** The props of the row of slots: the slot states and the words that say how many are busy. */
export type PoolSlotRowProps = Readonly<{ slots: ReturnType<typeof poolOf>["slots"]; text: string }>;

/** The reads the pool's notes draw from: the health number, the flaky tests and the CI weeks, each as its hook returns it. */
export type PoolReads = Readonly<{ health: ReturnType<typeof useHealth>; flakes: ReturnType<typeof useFlakes>; ciWeeks: ReturnType<typeof useCiWeeks> }>;

/** The props of the pool's notes: the queue, and the reads the notes draw from. */
export type PoolNotesProps = Readonly<{ queue: QueueView; reads: PoolReads }>;

/** The props of the pool's controls: the words, the pool, and whether the pause button is off. */
export type PoolControlsProps = Readonly<{ words: PoolWords; pool: Pool; disabled: boolean }>;

/** The props of the org checks note: the org's open and stale checks, and why the checks file cannot be read, when it cannot. */
export type OrgChecksProps = Readonly<{ org: QueueView["afterMergeOrg"]; unreadable: QueueView["afterMergeUnreadable"] }>;

/** The props of the CI weeks note: the last two complete weeks and the week so far, or the reason they cannot be read. */
export type CiWeeksNoteProps = Readonly<{ weeks: CiWeeksView | null }>;

/** The props of the flaky tests note: the tests that flaked, or the reason the log cannot be read. */
export type FlakyTestsProps = Readonly<{ flakes: FlakesView | null }>;

/** The props of the health number: the person interventions by day, or null before the read. */
export type HealthNumberProps = Readonly<{ health: InterventionsView | null }>;
