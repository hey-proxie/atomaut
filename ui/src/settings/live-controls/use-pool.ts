import { type Dispatch, type SetStateAction, useEffect, useState } from "react";

import type { Answer } from "../../api/answer.types.ts";
import type { Client } from "../../api/client.ts";
import type { QueueView } from "../../api/types.ts";
import type { LifecycleView } from "../../lifecycle/Lifecycle.types.ts";
import type { SaveState } from "./use-choices.types.ts";
import type { Pool, PoolAnswerInputs, SettleSave } from "./use-pool.types.ts";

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

async function applyAnswer({ queue, setAnswered }: PoolAnswerInputs, change: Promise<Answer<QueueView>>, settle: SettleSave) {
  settle({ kind: "saving" });
  const result = await change;
  showAnswer(setAnswered, result, settle);
  queue.refresh();
}

function showAnswer(setAnswered: Dispatch<SetStateAction<QueueView | null>>, result: Answer<QueueView>, settle: SettleSave) {
  if (result.ok) {
    setAnswered(result.data);
    settle({ kind: "saved" });
  } else {
    settle({ kind: "failed", sentence: result.refusal });
  }
}
