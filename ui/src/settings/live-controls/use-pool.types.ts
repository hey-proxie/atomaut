import type { Dispatch, SetStateAction } from "react";

import type { QueueView } from "../../api/types.ts";
import type { LifecycleView } from "../../lifecycle/Lifecycle.types.ts";
import type { SaveState } from "./use-choices.types.ts";

/** Sets the number of workers from the text typed in the field. */
export type SetMaxText = (text: string) => void;

/** Settles the save state of a control: saving, saved, or failed with its sentence. */
export type SettleSave = (state: SaveState) => void;

/** The worker pool as its controls draw it: the number of workers, whether they are paused, and how to change them. */
export type Pool = Readonly<{
  /** How many runs work at once, as the instance last said; null until the queue has been read. */
  max: number | null;
  /** Whether workers are paused: the queue's word, where only an explicit `false` is started, as today's page reads it. Null until the queue has been read. */
  paused: boolean | null;
  maxState: SaveState;
  pauseState: SaveState;
  /** True while the queue shown is the tab's kept copy: the controls wait for the instance's own answer, so Pause never acts on a state that has changed since. */
  waiting: boolean;
  setMax: SetMaxText;
  togglePause: () => void;
}>;

/** What a control's answer is applied to: the shell's queue, and the setter of the answer the page keeps. */
export type PoolAnswerInputs = Readonly<{ queue: LifecycleView<QueueView>; setAnswered: Dispatch<SetStateAction<QueueView | null>> }>;
