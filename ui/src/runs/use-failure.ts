import { useState } from "react";
import type { QueueView } from "../api/types.ts";
import type { LifecycleView } from "../lifecycle/Lifecycle.types.ts";
import type { Pool } from "../settings/use-pool.ts";
import type { SaveState } from "../settings/use-choices.ts";
import { NOT_PUBLISHED } from "./publish-model.ts";
import type { RunActions } from "./use-run-actions.ts";
import { useDismissable, type Publisher } from "./use-publish.ts";

/** What the banner shows: the sentence, and the heading it carries when the sentence is a failed publish. */
export type Failure = Readonly<{ sentence: string | null; title: string | undefined; retry: () => void; dismiss: () => void }>;

/**
 * The one failure the page shows: the server's sentence for an action a row's button was refused, else for a Publish it refused, else the publisher's reason when the publish run failed (`failedRun`, null on a
 * machine with no publisher), else for a Pause or Start workers it was refused, else for a queue read that failed. The two publish sentences are headed "Not published." Retry clears the refusals and
 * reads the queue again; Dismiss clears them too, and the banner hides that sentence until the next failure.
 * A pool refusal is a state the hook keeps; the page marks the one it has cleared, and a new refusal is a new state.
 * @param props what the banner is drawn from
 * @param props.queue the queue the page reads
 * @param props.actions the row actions and their refusal
 * @param props.publisher the publisher and its refusal
 * @param props.failedRun the publisher's reason when the publish run failed, or null
 * @param props.pool the worker pool and its pause state
 */
export function useFailure({ queue, actions, publisher, failedRun, pool }: Readonly<{ queue: LifecycleView<QueueView>; actions: RunActions; publisher: Publisher; failedRun: string | null; pool: Pool }>): Failure {
  const [cleared, setCleared] = useState<SaveState | null>(null);
  const failed = useDismissable(failedRun);
  const clear = () => {
    actions.clearRefusal();
    publisher.clearRefusal();
    failed.dismiss();
    setCleared(pool.pauseState);
  };
  return failureOf({ queue, actions, publisher, failedShown: failed.shown, poolSentence: poolSentenceOf(pool, cleared), clear });
}

function poolSentenceOf(pool: Pool, cleared: SaveState | null): string | null {
  return pool.pauseState.kind === "failed" && pool.pauseState !== cleared ? pool.pauseState.sentence : null;
}

function failureOf({ queue, actions, publisher, failedShown, poolSentence, clear }: Readonly<{ queue: LifecycleView<QueueView>; actions: RunActions; publisher: Publisher; failedShown: string | null; poolSentence: string | null; clear: () => void }>): Failure {
  const readSentence = queue.state === "error" ? queue.refusal : null;
  const publishSentence = publisher.refusal ?? failedShown;
  const rowSentence = actions.refusal;
  return {
    sentence: rowSentence ?? publishSentence ?? poolSentence ?? readSentence,
    title: rowSentence === null && publishSentence !== null ? NOT_PUBLISHED : undefined,
    retry: () => { clear(); queue.refresh(); },
    dismiss: clear,
  };
}
