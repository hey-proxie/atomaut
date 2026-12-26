import type { RunPlace } from "../pool/pool-paths.types.ts";
import type { ResumeNote } from "../queue/queue-entries-and-outcomes.ts";

export type RestartRun = { who: string; place: RunPlace; note: ResumeNote; workspace: string; session: string | undefined };

/** What keeping a pane that lost its environment is told. */
export type KeepMissingGiven = { who: string; place: RunPlace; note: ResumeNote; why: string };

/** The restart that is finished, and the workspace and pane it started in. */
export type FinishRestartGiven = { run: RestartRun; started: { workspace: string; pane: string }; first: string };
