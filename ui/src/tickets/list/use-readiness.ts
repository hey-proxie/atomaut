import { useEffect, useState } from "react";

import { compareCodeUnits } from "../../../../src/lib/code-unit-order.ts";
import type { Client } from "../../api/client.ts";
import type { Answered, Control, Poll, ReadinessScores, SetAnswered } from "./use-readiness.types.ts";

/** How often the page asks again while a ticket's score is still being made. */
export const READINESS_POLL_MS = 15_000;

const NONE: ReadinessScores = new Map();

/**
 * The readiness of the tickets `keys` names, as the instance answers it. A refusal shows none: the score only advises, so the page reads as it did before the feature.
 * The instance keeps scores by each description's hash, so asking again costs no model call; it starts one only for a description it has no score for. Nothing here holds a ticket back from the queue.
 * @param client the client that asks the instance
 * @param keys the keys of the listed tickets
 */
export function useReadiness(client: Client, keys: readonly string[]): ReadinessScores {
  const asked = [...keys].toSorted(compareCodeUnits).join(",");
  const [answered, setAnswered] = useState<Answered>({ asked: "", scores: NONE });
  useReadinessPoll(client, asked, setAnswered);
  return answered.asked === asked ? answered.scores : NONE;
}

function useReadinessPoll(client: Client, asked: string, setAnswered: SetAnswered): void {
  useEffect(() => {
    if (asked === "") return undefined;
    const control = pollControl();
    void askReadiness({ client, asked, setAnswered, control });
    return control.stop;
  }, [client, asked, setAnswered]);
}

function pollControl(): Control {
  let isStopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    isStopped: () => isStopped,
    schedule: (next) => { timer = setTimeout(next, READINESS_POLL_MS); },
    stop: () => {
      isStopped = true;
      clearTimeout(timer);
    },
  };
}

async function askReadiness(poll: Poll): Promise<void> {
  const answer = await poll.client.readiness(poll.asked.split(","));
  if (poll.control.isStopped() || !answer.ok || answer.data.on !== true) return;
  const scores = new Map(Object.entries(answer.data.scores));
  poll.setAnswered({ asked: poll.asked, scores });
  if (scores.values().some((view) => view.state === "pending")) poll.control.schedule(() => void askReadiness(poll));
}
