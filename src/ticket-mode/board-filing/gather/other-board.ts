// @ts-check
/**
 * A finding about a repository that is not this board's: collected to be sent to the board that owns it, or held.
 */
import { movedRepositoryOf, ownerWanted } from "../../repo-holds/owning-board.ts";
import { namedRepositories, repositoryOwner } from "../../repo-holds/repository-owner.ts";
import { warmOrigins } from "../../reviewer-port/reviewer-port/clone-repositories.ts";
import type { Finding } from "../agent-filing/found.types.ts";
import type { Named, Read, Settle } from "../gather.types.ts";
import type { HeldEntry } from "../held/held.types.ts";
import type { PassState } from "../pass-state.ts";
import type { PendingFinding } from "../pending.types.ts";
import { didDropIfHappened, lastHeldAs } from "./gather-reads.ts";
import { holdAgain } from "./held-again.ts";
import { holdUnconfirmed, movedMeta } from "./moved.ts";

/**
 * Settle the finding `read` when it is not this board's to file: sent to the board that owns its repository, or held. The repository the finding names decides, so a run that left the queue can still be answered
 * for; one that names none goes by the repositories its run worked in, which a run off the queue no longer says, so what was held as moved stays held as it was.
 * @param state the pass
 * @param read the finding
 */
export async function didSettleElsewhere(state: PassState, read: Read): Promise<boolean> {
  const { run, found, finding } = read;
  const sent = state.ledger.unconfirmed?.[finding.id];
  if (sent !== undefined) holdUnconfirmed(state.movedPass(), finding, sent);
  if (sent !== undefined) return true;
  const named = await namedOwner(state, found);
  if (named !== undefined) return didSettleNamed(state, read, named);
  if (run.entry === undefined) return isKeptMoved(state, finding);
  const moved = movedRepositoryOf(run.entry, state.ctx.store.get());
  return moved === undefined ? false : didSettleForOther(state, read, () => { read.bound.push({ moved, finding }); });
}

/**
 * Whose repository `found` is about: the one its worker gave, else the one repository of another board its title names. Undefined when neither says.
 * @param state the pass
 * @param found the finding
 */
async function namedOwner(state: PassState, found: Finding): Promise<Named | undefined> {
  const read = state.movedPass().owning.read();
  const [only, ...others] = namedRepositories(found.title, read);
  const repository = found.repository ?? (others.length === 0 ? only : undefined);
  if (repository === undefined) return undefined;
  const { clones } = state.ctx.settings;
  const owner = repositoryOwner(repository, { queue: state.ctx.store.get(), read, clones, origins: await warmOrigins(clones, state.ctx.deps.originRun) });
  return { repository, owner, refusal: read.refusal };
}

/**
 * Settle the finding `read`, whose repository is known by name, answering false for one of this board's, which goes on to be filed here. Another board's or an unknown one is settled as {@link settleForOther} does.
 * @param state the pass
 * @param read the finding
 * @param named the repository, and whose it is
 */
async function didSettleNamed(state: PassState, read: Read, named: Named): Promise<boolean> {
  const { finding } = read;
  const { owner } = named;
  if (owner.kind === "own") return false;
  return didSettleForOther(state, read, () => {
    if (owner.kind === "elsewhere") read.bound.push({ moved: owner.target, finding });
    else holdUnowned(state, finding, named);
  });
}

/**
 * Settle the finding `read`, which is not this board's to file: dropped once the step it asks for has happened, unless a person released it, else settled by `settle`. Always true.
 * @param state the pass
 * @param read the finding
 * @param settle what collects it to be sent, or holds it
 */
async function didSettleForOther(state: PassState, read: Read, settle: Settle): Promise<true> {
  if (read.finding.released || !(await didDropIfHappened(state, read))) settle();
  return true;
}

/**
 * Hold `finding`, about a repository that is not this board's and that no connection lists.
 * @param state the pass
 * @param finding what the pass would file
 * @param named the repository it is about
 */
function holdUnowned(state: PassState, finding: PendingFinding, named: Named): void {
  const { repository, refusal } = named;
  const reason = `${finding.runKey}'s worker found "${finding.title}" in ${repository}, which is neither one of this board's nor in any connection's repos: not filed on this board`;
  const act = `${ownerWanted(repository, refusal)} and the board files it there on its next pass, or drop it with filing_dismiss`;
  state.holdAside(finding.id, { key: null, since: finding.since, reason, act }, movedMeta(finding));
}

/**
 * Hold `finding` again when the last pass held it as moved, answering whether it did. The board cannot send it any more, so a person does.
 * @param state the pass
 * @param finding a finding of a run that left the queue
 */
function isKeptMoved(state: PassState, finding: PendingFinding): boolean {
  const last = lastHeldAs(state, finding.id);
  if (last === undefined || !isForAnotherBoard(last)) return false;
  holdAgain(state, { ...movedOnly(last, finding), since: finding.since }, "its run has left the queue, so the board does not send it: file it by hand on the board that owns the repository, then dismiss it here with filing_dismiss");
  return true;
}

/**
 * Whether what the last pass held as `last` is another board's: held as moved, or gathered from a run that worked in a moved repository.
 * @param last what the last pass held
 */
const isForAnotherBoard = (last: HeldEntry): boolean => last.why === "moved" || last.moved === true;

/**
 * `last` as held for another board: one that was gathered is held anew as moved, with nothing of its rule.
 * @param last what the last pass held
 * @param finding what the pass would file
 */
const movedOnly = (last: HeldEntry, finding: PendingFinding): HeldEntry => (last.why === "moved" ? last : { ...movedMeta(finding), id: last.id, since: last.since });
