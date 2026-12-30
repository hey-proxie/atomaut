import type { RunEntry } from "../../src/runs/index.types.ts";
import { queueOf, RUNS_OF, type State } from "./run-detail-stand.ts";

export const queueFor = (state: State) => queueOf(RUNS_OF[state].runs);

export const runFor = (state: State): RunEntry => {
  const entry = queueFor(state).entries.find((candidate) => candidate.ticket.key === RUNS_OF[state].key);
  if (entry === undefined) throw new Error(`no run for ${state}`);
  return entry;
};
