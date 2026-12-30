// @ts-check
/** What a filing pass does with a finding that a rule of `tickets.filing.gather` matches (HEY-609): it is held for the rule, and never filed by the pass. */
import { movedRepositoryOf } from "../repo-holds/owning-board.ts";
import { currentRepositoryOf } from "../repo-holds/repository-owner.ts";
import { warmOrigins } from "../reviewer-port/reviewer-port.ts";
import type { Match, Read } from "./gather.types.ts";
import { didDropIfHappened, lastHeldAs, reposOf } from "./gather-reads.ts";
import { ruleFor } from "./gathered.ts";
import type { HeldMeta } from "./held.types.ts";
import { whyWords } from "./held-words.ts";
import type { PassState } from "./pass-state.ts";
import { severityField } from "./pending.ts";

/**
 * Settle the finding `read` when a rule gathers it, answering whether one does.
 * @param state the pass
 * @param read the finding
 */
export async function didGather(state: PassState, read: Read): Promise<boolean> {
  const match = await gatheredMatch(state, read);
  return match !== undefined && didSettleGathered(state, read, match);
}

/**
 * The rule that gathers the finding `read`, with the repositories it was matched by, or undefined. One a person released, one that names a ticket and one whose send to another board is unconfirmed are not gathered. The repository the
 * finding names decides which it is about, else any its run worked in; a run off the queue no longer says them all, so what the last pass gathered keeps its own.
 * @param state the pass
 * @param read the finding
 */
async function gatheredMatch(state: PassState, read: Read): Promise<Match | undefined> {
  const { run, found, finding } = read;
  const { filing, clones } = state.ctx.settings;
  if (filing.gather === undefined || isBeyondRules(state, read)) return undefined;
  const kept = run.entry === undefined ? (lastHeldAs(state, finding.id)?.repositories ?? []) : [];
  const repositories = found.repository === undefined ? [...new Set([...reposOf(state, run), ...kept])] : [found.repository];
  const ownership = { queue: state.ctx.store.get(), clones, origins: await warmOrigins(clones, state.ctx.deps.originRun) };
  const rule = ruleFor(filing.gather, { title: found.title, description: found.description, repositories }, (repository) => currentRepositoryOf(repository, ownership));
  if (rule === undefined) return undefined;
  return { rule: rule.name, repositories, ...(isOfMovedRun(state, read) && { moved: true }) };
}

/**
 * Whether the finding `read` goes by a run that worked in a repository that moved, so that another board would be sent it were it not gathered. A run off the queue no longer says, so what the last pass gathered keeps its answer.
 * @param state the pass
 * @param read the finding
 * @param read.run the finding's run
 * @param read.found the finding as its run wrote it
 * @param read.finding the finding as the pass would file it
 */
function isOfMovedRun(state: PassState, { run, found, finding }: Read): boolean {
  if (found.repository !== undefined) return false;
  if (run.entry === undefined) return lastHeldAs(state, finding.id)?.moved === true;
  return movedRepositoryOf(run.entry, state.ctx.store.get()) !== undefined;
}

/**
 * Whether no rule may gather the finding `read`: a person released it, it names a ticket, or its send to another board is unconfirmed.
 * @param state the pass
 * @param read the finding
 * @param read.found the finding as its run wrote it
 * @param read.finding the finding as the pass would file it
 */
const isBeyondRules = (state: PassState, { found, finding }: Read): boolean => finding.released === true || found.existing !== null || state.ledger.unconfirmed?.[finding.id] !== undefined;

/**
 * Settle the finding `read`, which a rule gathers: dropped once the step it asks for has happened, else held, never to be filed by the pass. Always true.
 * @param state the pass
 * @param read the finding
 * @param match the rule, and the repositories it was matched by
 */
async function didSettleGathered(state: PassState, read: Read, match: Match): Promise<true> {
  if (await didDropIfHappened(state, read)) return true;
  const { id, title, runKey, since, severity } = read.finding;
  const act = "one ticket for the rule settles several: filing_merge(ids, into: \"<ticket key>\"); filing_release(id, confirm: true) files it, filing_dismiss(id, reason, confirm: true) drops it";
  const meta: HeldMeta = { title, runKey, why: "gathered", escalation: null, ...severityField(severity), ...match };
  state.holdAside(id, { key: null, since, reason: `${runKey}'s worker found "${title}": ${whyWords("gathered", null)} (${match.rule})`, act }, meta);
  return true;
}
