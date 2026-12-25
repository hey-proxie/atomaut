import type { InstanceAnswers } from "../../test/fixtures.types.ts";
import type { Run } from "./use-writer-runs.types.ts";

/** The runs `/api/writer` lists; `show` replaces them, so the next read lists those. */
export type WriterView = { runs: Run[]; show: (runs: readonly Run[]) => void };

/** The runs `/api/writer` lists, which a check changes between reads, and the answers of an instance that writes tickets. */
export type WriterBoard = Readonly<{ view: WriterView; instance: InstanceAnswers }>;

/** What else the instance answers: its answers, or a function of the view for a `post` that adds to the runs. */
export type WriterMore = InstanceAnswers | ((view: WriterBoard["view"]) => InstanceAnswers);
