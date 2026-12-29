import type { ReactNode } from "react";

import type { RunBoard } from "./run-detail-model.types.ts";
import type { PullTone } from "./run-detail-model/pull-rows.types.ts";
import type { StepMark } from "./run-detail-model/steps.types.ts";
/** The 18-unit shapes of the header icon of each board that has a mark. Needs and Handed back share one, Queued and Blocked the dashed ring, and the Awaiting board draws none. */
export type Drawn = Readonly<{ tone: string; shape: ReactNode }>;

/** The props of the run icon: its board and an optional name. */
export type RunIconProps = Readonly<{ board: RunBoard; name?: string }>;

/** The props of the spinner: its size and its label. */
export type SpinnerProps = Readonly<{ size: number; label: string }>;

/** The props of a step mark icon: the mark it draws. */
export type StepMarkIconProps = Readonly<{ mark: StepMark }>;

/** The props of a pull request mark: its tone. */
export type PullMarkProps = Readonly<{ tone: PullTone }>;
