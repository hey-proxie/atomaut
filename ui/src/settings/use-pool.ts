import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type { Answer } from "../api/answer.types.ts";
import type { Client } from "../api/client.ts";
import type { QueueView } from "../api/types.ts";
import type { LifecycleView } from "../lifecycle/Lifecycle.types.ts";
import type { SaveState } from "./use-choices.ts";

export type Pool = Readonly<{
  /** How many runs work at once, as the instance last said; null until the queue has been read. */
  max: number | null;
  /** Whether workers are paused: the queue's word, where only an explicit `false` is started, as today's page reads it. Null until the queue has been read. */
  paused: boolean | null;
  maxState: SaveState;
  pauseState: SaveState;
  /** True while the queue shown is the tab's kept copy: the controls wait for the instance's own answer, so Pause never acts on a state that has changed since. */
  waiting: boolean;
  setMax: (text: string) => void;
  togglePause: () => void;
}>;

/**
 * The worker pool's two controls, which save as they change (`/api/max` and `/api/paused`). The queue the shell already polls is what they show; an answer is shown at once and the shell's
 * queue is asked to read again, so its badge and pill follow. A refusal says so beside the control and the control goes back to what the instance holds. A newer read of the queue is the instance's
 * word again.
 * @param client the client that saves the controls
 * @param queue the shell's queue poll, which the controls show until an answer comes
 */
export function usePool(client: Client, queue: LifecycleView<QueueView>): Pool {
  const { answered, setAnswered } = useKeptAnswer(queue);
  const [maxState, setMaxState] = useState<SaveState>({ kind: "idle" });
  const [pauseState, setPauseState] = useState<SaveState>({ kind: "idle" });
  const current = answered ?? queue.data;
  return {
    max: current?.max ?? null, paused: current === null ? null : current.paused !== false, maxState, pauseState, waiting: queue.cached && answered === null,
    setMax: (text) => void applyAnswer({ queue, setAnswered }, client.setMax(Number(text)), setMaxState),
    togglePause: () => void applyAnswer({ queue, setAnswered }, current?.paused === false ? client.pause() : client.resume(), setPauseState),
  };
}

function useKeptAnswer(queue: LifecycleView<QueueView>) {
  const [answered, setAnswered] = useState<QueueView | null>(null);
  useEffect(() => setAnswered(null), [queue.data]);
  return { answered, setAnswered };
}

async function applyAnswer(
  { queue, setAnswered }: Readonly<{ queue: LifecycleView<QueueView>; setAnswered: Dispatch<SetStateAction<QueueView | null>> }>,
  change: Promise<Answer<QueueView>>,
  settle: (state: SaveState) => void,
) {
  settle({ kind: "saving" });
  const result = await change;
  showAnswer(setAnswered, result, settle);
  queue.refresh();
}

function showAnswer(setAnswered: Dispatch<SetStateAction<QueueView | null>>, result: Answer<QueueView>, settle: (state: SaveState) => void) {
  if (result.ok) {
    setAnswered(result.data);
    settle({ kind: "saved" });
  } else {
    settle({ kind: "failed", sentence: result.refusal });
  }
}
