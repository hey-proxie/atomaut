import type { PullRequest } from "../../readings/wakes-per-row.ts";
import type { TraceEvent } from "../store.ts";
import type { budgetedGh } from "./github-budget.ts";
import type { Gh } from "./github-events.types.ts";
import type { KeptValidators } from "./github-merged-reads/named-subject.types.ts";

/** The inputs of reading the GitHub events of the merged pull requests and rows: the pull requests, the rows' repository, the events the store holds, and the reader. */
export type MergedInput = { pulls: PullRequest[]; rowRepo: string; held: TraceEvent[]; gh: Gh; };

/** The inputs of reading the subjects the wakes of a window name. */
export type NamedEventsInput = { held: TraceEvent[]; since: number; rowRepo: string; gh: ReturnType<typeof budgetedGh>; validators?: KeptValidators; };
