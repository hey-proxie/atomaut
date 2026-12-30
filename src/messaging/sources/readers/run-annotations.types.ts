import type { RunAnswer } from "../answers.types.ts";
import type { Repository } from "./repository.types.ts";

/** The failed runs to read annotations of, and the state directory that caches them. */
export type RunAnnotationsQuery = Repository & { runs: RunAnswer[]; stateDir: string; };

/** The annotations read so far, by run id, and how many failed runs are still unread. */
export type RunAnnotations = { known: AnnotationCache; unreadCount: number; };

/** One failed run, as the GitHub runs listing gives it. */
export type RunRef = Repository & { run: RunAnswer; };

/** The annotation messages kept for each run id. */
export type AnnotationCache = Record<string, string[]>;
