/**
 * Which reviewer instances the tick ends, and what each ending writes: an instance ends when its pull request has merged or closed, and one whose pull request is
 * still open is reconciled against the listing before anything is ended.
 */
import { listingIsComplete } from "../agents/herdr-agents.ts";
import { reviewerInstance, subjectMention } from "../review/review-attribution.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { hasNoAgent, REVIEWER_DEAD_AFTER_TICKS } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { closeReviewer } from "../ticket-mode/reviewer-gate/reviewer-workspaces.ts";
import { WAKEABLE } from "./exit-and-limits.ts";

/**
 * `absentTicks` counts complete listings that lacked it; `absentNoted` is the last thing written to the absences ledger about it, so a state that does not change writes one line and not one per tick. `duplicateNoted` is how many agentless duplicates the ledger last said it saw (#3482).
 */
export type ReviewerInstance = {spawnedAt: number, absentTicks?: number, absentNoted?: string, duplicateNoted?: number};

/**
 * The standing pane whose name has the SHAPE of an instance (`reviewer-1` reads as pull request 1's) and is not one. `reviewer-2` is
 * excluded by {@link reviewerInstance} itself (`RETIRED_REVIEWERS`); this one is not retired, so it is named HERE, where the sweep that
 * would otherwise end it is, and not in the attribution module whose "retired" is a claim about history.
 */
const STANDING_REVIEWER_PANES = Object.freeze(["reviewer-1"]);

/**
 * MAY THIS WORKSPACE BE CLOSED NOW. A registered instance is left until it is between turns (`WAKEABLE`). A RESTORED one is left only while it
 * reads as WORKING: the pane herdr restores sits at a prompt and reports neither idle nor done, so asking it to be "between turns" would leave
 * exactly the pane this exists for. Its pull request is closed, so there is no review for it to be in the middle of.
 *
 * @param agent the instance's pane
 * @param agent.status the status the pane reports
 * @param flags the restore flag
 * @param flags.restored true when herdr restored the workspace after a restart
 */
const mayBeEnded = (agent: { status: string; }, { restored }: { restored: boolean; }) => (restored ? agent.status !== "working" : WAKEABLE.includes(agent.status));


/**
 * END EVERY REVIEWER INSTANCE WHOSE PULL REQUEST HAS MERGED OR CLOSED, and write one ledger line for each ending.
 *
 * THE REGISTRY'S KEYS, AND THE WORKSPACES THAT CARRY AN INSTANCE'S NAME WITHOUT ONE ({@link restoredReviewers}, #3458): herdr restores closed
 * workspaces after a restart, and the ending had already deleted the key. STILL NEVER A WORKSPACE THAT MERELY LOOKS LIKE ONE: the two
 * standing panes stay running until `ceo` closes them (Done-when 6) -- `reviewer-2` is a name the retired pane carries, and `reviewer-1`
 * is excluded by name -- and a restored workspace is asked of ITS pull request's own repository, as a registered one is. An
 * instance survives head-changing pushes -- it is ended by the PULL REQUEST's state, not by a verdict.
 *
 * AN ENDING REMOVES THE INSTANCE'S CHECKOUT TOO (Done-when 7): a tree that outlives its pull request is #2163's
 * defect. The workspace closes first (nothing may be reading the tree), and a tree that will not go leaves the
 * instance REGISTERED, so the next tick -- which finds the workspace already gone -- retries just the removal.
 *
 * A LOOKUP THAT CANNOT ASK ENDS NOTHING, a working instance is left until it is between turns, and a workspace that
 * will not close is left, said, and retried -- no line is written for an ending that did not happen.
 *
 * A registered instance whose pull request is still OPEN is not ended, but it is reconciled against the listing
 * ({@link reconcileOpenReviewer}): one that a COMPLETE listing keeps not showing is cleared, so a replacement can start. A restored one
 * under an OPEN pull request is left as it is: it has no key to reconcile.
 *
 * Ending an instance also ends the runs of its seat's causes, since a cap that outlived its seat would refuse for ever.
 *
 * @param agents the labelled panes on the listing
 * @param deps the inputs an ending uses
 * @param deps.registry the registry, keyed by instance label
 * @param deps.now the clock, in milliseconds
 * @param deps.run runs a command and returns its output
 * @param deps.prState reads the state of a pull request, or null when it cannot
 * @param deps.removeCheckout removes an instance's checkout, returning why it would not go, or null
 * @param deps.record writes an ending to the ledger
 * @param deps.warn writes a warning line
 * @param deps.recordAbsence writes an absence to the ledger
 * @param deps.endRuns ends the runs of a seat's causes
 */
export function endFinishedReviewers(agents: { label: string; status: string; }[], deps: { registry: Record<string, ReviewerInstance>; now: number; run: (args: string[]) => string; prState: (pr: number, key: string) => string | null; removeCheckout: (session: string, pr: number, key: string) => string | null; record: (line: object) => void; warn: (line: string) => void; recordAbsence?: (line: object) => void; endRuns?: (session: string) => void; }): { ended: string[]; cleared: string[]; registry: Record<string, ReviewerInstance>; } {
  const registry = { ...deps.registry };
  const ended: string[] = [];
  const cleared: string[] = [];
  const restored = restoredReviewers(agents, registry);
  for (const session of [...Object.keys(registry), ...restored]) endOneReviewer({ session, instance: reviewerInstance(session), agents, restored, registry, ended, cleared, deps });
  return { ended, cleared, registry };
}

/**
 * THE REVIEWER WORKSPACES ON THE LISTING THAT THE REGISTRY DOES NOT HOLD (#3458): the label of an instance shape, once each, minus the
 * standing panes. An ending deletes its registry key, so a workspace that comes back AFTER one -- herdr restarted in the same second and
 * restored the closed workspaces (agent-org #35, #36, 2026-10-02) -- is invisible to a walk of the keys. It is not a pane nobody started:
 * its label says which pull request it was for, and that pull request answers whether it may stay.
 *
 * @param agents the labelled panes on the listing
 * @param registry the registry, keyed by instance label
 */
export function restoredReviewers(agents: { label: string; }[], registry: Record<string, unknown>): string[] {
  const labels = new Set(agents.map((a) => a.label));
  return [...labels].filter((label) => !Object.hasOwn(registry, label) && !STANDING_REVIEWER_PANES.includes(label) && reviewerInstance(label) !== null);
}


function endOneReviewer({ session, instance, agents, restored, registry, ended, cleared, deps }: { session: string; instance: { key: string; number: number; } | null; agents: { label: string; status: string; }[]; restored: string[]; registry: Record<string, ReviewerInstance>; ended: string[]; cleared: string[]; deps: Parameters<typeof endFinishedReviewers>[1] }): void {
  const state = reviewedPullRequestState(session, instance, deps);
  if (state === null) return;
  if (state === "open" && restored.includes(session)) return;
  const reconciled = state === "open" ? reconcileOpenReviewer({ session, pr: Number(instance?.number), agents, before: registry[session] }, deps) : undefined;
  if (reconciled !== undefined && reconciled !== null) {
    Object.assign(registry, { [session]: reconciled });
    return;
  }
  if (reconciled === undefined && !endFinishedReviewer({ session, instance, state, restored: restored.includes(session) }, agents, deps)) return;
  endedInstance({ session, reconciled, registry, ended, cleared, deps });
}

function endedInstance({ session, reconciled, registry, ended, cleared, deps }: { session: string; reconciled: ReviewerInstance | null | undefined; registry: Record<string, ReviewerInstance>; ended: string[]; cleared: string[]; deps: Parameters<typeof endFinishedReviewers>[1] }): void {
  Reflect.deleteProperty(registry, session);
  deps.endRuns?.(session);
  (reconciled === null ? cleared : ended).push(session);
}

/**
 * A registered reviewer under a pull request that is STILL OPEN, and the listing that may not show it (#2465).
 * Returns the entry the registry keeps for `session` (`before`, as observed this tick), or `null` when the instance was called dead
 * and its key is to be removed.
 *
 * ITS CHECKOUT IS LEFT WHERE IT IS: {@link prepareReviewCheckout} re-points an existing tree, which is what lets the
 * fresh instance reuse the dead one's path. AN ABSENT INSTANCE HAS NOTHING TO CLOSE; an AGENTLESS workspace (#2534: codex
 * exited and left the pane) is closed when the count says dead, and only then is the key cleared. Every
 * observation that changes what a reader would want to know is written to the absences ledger, so the refusal
 * {@link spawnableReviewer} keeps making is readable from an org read and not only from a tick's stderr.
 * The workspace closes before its key goes, since the label is what blocks the next spawn: a key cleared over a workspace that will not close would only trade this refusal for the spawn's. A close that fails keeps the key one tick short of dead.
 * The one that holds an agent speaks for the instance: a workspace with no agent under the same label must not make a live reviewer look dead.
 *
 * @param given the session and its open pull request, the labelled panes and the entry the registry holds
 * @param given.session the registry key, which is the workspace label
 * @param given.pr the open pull request the instance reviews
 * @param given.agents the labelled panes on the listing
 * @param given.before the registry entry as it stood before this tick
 * @param deps the inputs this check uses
 * @param deps.now the clock, in milliseconds
 * @param deps.run runs a command and returns its output
 * @param deps.warn writes a warning line
 * @param deps.recordAbsence writes an absence to the ledger
 */
function reconcileOpenReviewer({ session, pr, agents, before }: { session: string; pr: number; agents: { label: string; status: string; }[]; before: ReviewerInstance; }, deps: { now: number; run: (args: string[]) => string; warn: (line: string) => void; recordAbsence?: (line: object) => void; }): ReviewerInstance | null {
  const complete = listingIsComplete(agents);
  const holders = agents.filter((a) => a.label === session);
  const holder = holders.find((h) => !hasNoAgent(h)) ?? holders[0];
  const agentless = holder !== undefined && hasNoAgent(holder);
  const seen = observeOpenReviewer(before, { listed: holder !== undefined && !agentless, complete, agentless });
  const stuck = seen.entry === null && agentless && !closeReviewer(session, deps);
  const kept = seen.entry === null && !stuck ? null : (seen.entry ?? { ...before, absentTicks: REVIEWER_DEAD_AFTER_TICKS - 1, absentNoted: "close-failed" });
  const event = stuck ? "close-failed" : seen.event;
  if (event !== null) noteAbsence({ session, pr, event, ticks: seen.absentTicks, complete, agentless }, deps);
  return kept === null ? null : withDuplicatesNoted({ session, pr, holders }, kept, deps);
}

/**
 * Write one absence observation to the ledger and to the tick's stderr. `agentless` says which of the two it was: a
 * workspace that is not in the listing, or one that is and holds no agent (#2534).
 *
 * @param given the session, its open pull request, the observed event and the counts, and whether the listing is complete
 * @param given.session the registry key, which is the workspace label
 * @param given.pr the open pull request the instance reviews
 * @param given.event what was observed, as the ledger names it
 * @param given.ticks the absent ticks counted so far
 * @param given.complete true when the listing was complete
 * @param given.agentless true when the workspace is listed but holds no agent
 * @param deps the inputs this write uses
 * @param deps.now the clock, in milliseconds
 * @param deps.warn writes a warning line
 * @param deps.recordAbsence writes an absence to the ledger
 */
function noteAbsence({ session, pr, event, ticks, complete, agentless }: { session: string; pr: number; event: string; ticks: number; complete: boolean; agentless: boolean; }, deps: { now: number; warn: (line: string) => void; recordAbsence?: (line: object) => void; }) {
  deps.recordAbsence?.({ session, pr, at: new Date(deps.now).toISOString(), event, absentTicks: ticks,
    needed: REVIEWER_DEAD_AFTER_TICKS, listing: complete ? "complete" : "partial",
    presence: agentless ? "workspace with no agent" : "absent from the listing" });
  deps.warn(`reviewer teardown: "${session}" is registered for OPEN PR #${pr} and herdr's ${complete ? "complete" : "PARTIAL"} `
    + `listing ${agentless ? "shows a workspace with NO AGENT in it" : "does not show it"} (${event}, ${ticks}/${REVIEWER_DEAD_AFTER_TICKS}).`);
}

/**
 * A workspace with NO AGENT under a label whose other workspace HOLDS one (#3482), written to the absences ledger ONCE, so the
 * duplicate is seen while the pull request is open and not only the day the teardown cannot end it. `duplicateNoted` on the registry
 * entry is what makes it once, and is dropped when the duplicate goes so a later one is reported again. Returns the entry with
 * `duplicateNoted` brought up to date; `entry` itself is not changed.
 *
 * @param given the session, its open pull request and the workspaces under its label
 * @param given.session the registry key, which is the workspace label
 * @param given.pr the open pull request the instance reviews
 * @param given.holders the workspaces under the label, with their status
 * @param entry the registry entry to bring up to date
 * @param deps the inputs this check uses
 * @param deps.now the clock, in milliseconds
 * @param deps.warn writes a warning line
 * @param deps.recordAbsence writes an absence to the ledger
 */
function withDuplicatesNoted({ session, pr, holders }: { session: string; pr: number; holders: { status: string; }[]; }, entry: ReviewerInstance, deps: { now: number; warn: (line: string) => void; recordAbsence?: (line: object) => void; }): ReviewerInstance {
  const duplicates = holders.some((h) => !hasNoAgent(h)) ? holders.filter(hasNoAgent).length : 0;
  if (duplicates === 0) return withoutKeys(entry, "duplicateNoted");
  if (entry.duplicateNoted === duplicates) return entry;
  deps.recordAbsence?.({ session, pr, at: new Date(deps.now).toISOString(), event: "duplicate-agentless", duplicates,
    presence: `${duplicates} workspace(s) with no agent beside one that holds one` });
  deps.warn(`reviewer teardown: "${session}" for OPEN PR #${pr} has ${duplicates} more workspace(s) under its label that hold NO agent `
    + `-- the ending closes every workspace under the label, so they go with it.`);
  return { ...entry, duplicateNoted: duplicates };
}

/**
 * What one tick's listing does to a registered reviewer whose pull request is still open: its next registry entry
 * (`null` when it is dead and the key goes) and the line worth writing, or `null` when nothing changed that a
 * reader would want.
 *
 *  - LISTED: alive, and the count starts again -- presence is positive evidence even in a partial listing.
 *  - ABSENT FROM A PARTIAL LISTING: nothing learned. The count is HELD, not reset, so a listing that keeps
 *    failing cannot starve a real death of its ticks, and not advanced, so it cannot manufacture one.
 *  - ABSENT FROM A COMPLETE LISTING: one more tick, and dead at {@link REVIEWER_DEAD_AFTER_TICKS}.
 *
 * `listed` is presence WITH an agent. A workspace that holds none (`agentless`, #2534) is `listed: false`: it is absent as
 * far as the count goes, and the caller closes it when the count says dead, since its label is what blocks a respawn.
 *
 * @param entry the registry entry as it stood before this tick
 * @param given whether the instance was listed, whether the listing is complete, and whether its workspace is agentless
 * @param given.listed true when the instance is listed with an agent
 * @param given.complete true when the listing was complete
 * @param given.agentless true when the workspace is listed but holds no agent, false by default
 */
export function observeOpenReviewer(entry: ReviewerInstance, { listed, complete, agentless = false }: { listed: boolean; complete: boolean; agentless?: boolean; }): { entry: ReviewerInstance | null; event: string | null; absentTicks: number; } {
  const { absentTicks = 0, absentNoted, ...kept } = entry;
  if (listed) return { entry: kept, event: null, absentTicks: 0 };
  const kind = agentless ? "agentless" : "absent";
  if (!complete) {
    const event = absentNoted === "unconfirmed" ? null : `${kind}-unconfirmed`;
    return { entry: { ...kept, absentTicks, absentNoted: "unconfirmed" }, event, absentTicks };
  }
  const ticks = absentTicks + 1;
  if (ticks >= REVIEWER_DEAD_AFTER_TICKS) return { entry: null, event: "cleared", absentTicks: ticks };
  return { entry: { ...kept, absentTicks: ticks, absentNoted: `seen-${ticks}` }, event: `${kind}-seen`, absentTicks: ticks };
}

/**
 * The state of the pull request a reviewer instance reviews -- asked of ITS repository -- or `null`, saying so, when it could
 * not be read (the instance is then left running: an unreadable state is never "closed").
 *
 * @param session the registry key, which is the workspace label
 * @param instance the registry entry's pull request number and repository key, or null
 * @param deps the inputs this read uses
 * @param deps.prState reads the state of a pull request, or null when it cannot
 * @param deps.warn writes a warning line
 */
function reviewedPullRequestState(session: string, instance: { key: string; number: number; } | null, deps: { prState: (pr: number, key: string) => string | null; warn: (line: string) => void; }): string | null {
  if (instance === null) return null;
  const state = deps.prState(instance.number, instance.key);
  if (state === null) {
    deps.warn(`reviewer teardown: could not read PR ${subjectMention({ repoKey: instance.key, number: instance.number })}'s state -- leaving "${session}" running.`);
  }
  return state;
}

/**
 * END ONE FINISHED INSTANCE: its workspace, its checkout, then the ledger line -- in that order, and `false` with a warning at the first step that
 * would not. The registry's key is the CALLER's to drop on `true`, so a restored workspace (no key) and a registered one end the same way.
 *
 * @param given the session, its registry entry, the pull request's state, and whether herdr restored the workspace
 * @param given.session the registry key, which is the workspace label
 * @param given.instance the registry entry's pull request number and repository key, or null
 * @param given.state the pull request's state as GitHub gives it, for example closed
 * @param given.restored true when herdr restored the workspace and no key holds it
 * @param agents the labelled panes on the listing
 * @param deps the inputs an ending uses
 * @param deps.now the clock, in milliseconds
 * @param deps.run runs a command and returns its output
 * @param deps.removeCheckout removes an instance's checkout, returning why it would not go, or null
 * @param deps.record writes an ending to the ledger
 * @param deps.warn writes a warning line
 */
function endFinishedReviewer({ session, instance, state, restored }: { session: string; instance: { key: string; number: number; } | null; state: string; restored: boolean; }, agents: { label: string; status: string; }[], deps: { now: number; run: (args: string[]) => string; removeCheckout: (session: string, pr: number, key: string) => string | null; record: (line: object) => void; warn: (line: string) => void; }): boolean {
  const pr = instance === null ? null : instance.number;
  const holders = agents.filter((a) => a.label === session);
  const present = holders.length > 0;
  if (present && !holdersMayBeEnded(holders, { restored })) return false;
  if (present && !closeReviewer(session, deps)) return false;
  if (!checkoutRemovedOrWarn({ session, pr, key: instance?.key ?? "", deps })) return false;
  deps.record({ session, pr, state, at: new Date(deps.now).toISOString(), workspace: present ? "closed" : "already gone", checkout: "removed" });
  if (restored) deps.warn(`reviewer teardown: "${session}" was not registered -- herdr brought it back after an ending -- and PR #${pr} is ${state}.`);
  return true;
}

function checkoutRemovedOrWarn({ session, pr, key, deps }: { session: string; pr: number | null; key: string; deps: Parameters<typeof endFinishedReviewer>[2] }): boolean {
  const left = deps.removeCheckout(session, Number(pr), key);
  if (left === null) return true;
  deps.warn(`reviewer teardown: "${session}" is finished but its checkout was not removed (${left}) -- retried next tick.`);
  return false;
}

/**
 * MAY THE WORKSPACES UNDER ONE LABEL ALL BE CLOSED NOW (#3482). A duplicate that holds no agent is not a reviewer in the middle of a
 * turn, and its `unknown` status would otherwise stop the instance whose OTHER workspace is idle from ever being ended; it counts only
 * when it is all there is, which is the lone agentless workspace {@link mayBeEnded} has always judged.
 *
 * @param holders the workspaces under one label, with their status
 * @param flags the restore flag
 * @param flags.restored true when herdr restored the workspace after a restart
 */
function holdersMayBeEnded(holders: { status: string; }[], { restored }: { restored: boolean; }) {
  const withAgent = holders.filter((h) => !hasNoAgent(h));
  return (withAgent.length > 0 ? withAgent : holders).every((h) => mayBeEnded(h, { restored }));
}
