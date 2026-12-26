import type { CloneProject } from "./check-changed-warm-caches.types.ts";

/** A clone of a lint fixture, which also reports the names of the files its lint rule has linted. */
export interface LintClone extends CloneProject { linted: () => string[] }
