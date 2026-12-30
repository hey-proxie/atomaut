// @ts-check
/** What the filing pass reads of one finding, for the module that settles it (`gather.ts`) and the one that gathers it (`gather-rules.ts`). */
import { repositorySlugOf } from "../../board-view/pull-url.ts";
import { toolPinOf } from "../../pool-prepare/pool-pin.ts";
import { reposOfEntry } from "../../repo-holds/holds.ts";
import type { Read, Run } from "../gather.types.ts";
import type { HeldEntry } from "../held/held.types.ts";
import { withDropped } from "../ledger.ts";
import type { PassState } from "../pass-state.ts";
import { happenedWords } from "./happened-step.ts";

/**
 * The entry of `id` in the last pass's held filings, if it was held.
 * @param state the pass
 * @param id the filing's id
 */
export const lastHeldAs = (state: PassState, id: string): HeldEntry | undefined => state.marked.lastHeld.find((entry) => entry.id === id);

/**
 * Drop the finding `read` when the step it asks for has happened, recording why, and answer whether it did.
 * @param state the pass
 * @param read the finding
 */
export async function didDropIfHappened(state: PassState, read: Read): Promise<boolean> {
  const { run, found, finding } = read;
  const runLog = state.ctx.store.get().runLog ?? {};
  const reads = { runLog, codeHost: state.ctx.codeHost, toolRoot: () => toolPinOf(state.ctx).toolRoot };
  const reason = await happenedWords(reads, found, reposOf(state, run));
  if (reason === null) return false;
  state.record((ledger) => withDropped(ledger, finding.id, { at: state.at, reason, title: found.title, runKey: run.key }));
  state.say(`board filing: dropped ${finding.id}: ${reason}`);
  return true;
}

/**
 * The repositories `run` worked in: what its entry says, and those of the pull requests its log holds, which are left once it is off the queue.
 * @param state the pass
 * @param run a run on the queue, or one that left it with something held
 */
export function reposOf(state: PassState, run: Run): string[] {
  const pulls = (state.ctx.store.get().runLog?.[run.key] ?? []).flatMap((event) => (event.kind === "pr-opened" || event.kind === "merged" ? [repositorySlugOf(event.url) ?? ""] : []));
  const named = run.entry === undefined ? [] : reposOfEntry({ ...run.entry, repos: run.entry.repos ?? [] });
  return [...named, ...pulls].filter((repository) => repository !== "");
}
