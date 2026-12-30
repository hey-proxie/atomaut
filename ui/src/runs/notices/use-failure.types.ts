import type { QueueView } from "../../api/types.ts";
import type { LifecycleView } from "../../lifecycle/Lifecycle.types.ts";
import type { Pool } from "../../settings/live-controls/use-pool.types.ts";
import type { Publisher } from "../actions/use-publish.types.ts";
import type { RunActions } from "../actions/use-run-actions.types.ts";

/** What the banner shows: the sentence, and the heading it carries when the sentence is a failed publish. */
export type Failure = Readonly<{ sentence: string | null; title: string | undefined; retry: () => void; dismiss: () => void }>;

/** The inputs of the failure banner: the queue, the row actions, the publisher, the publish run's reason when it failed, and the worker pool. */
export type UseFailureProps = Readonly<{ queue: LifecycleView<QueueView>; actions: RunActions; publisher: Publisher; failedRun: string | null; pool: Pool }>;

/** The inputs of the failure sentence: the queue, the row actions, the publisher, what the publish run shows, the pool's sentence, and the call that clears them. */
export type FailureOfProps = Readonly<{ queue: LifecycleView<QueueView>; actions: RunActions; publisher: Publisher; failedShown: string | null; poolSentence: string | null; clear: () => void }>;
