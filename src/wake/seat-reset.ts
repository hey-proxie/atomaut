/**
 * The handoff queue is append-only on both sides: nothing rewrites the file, so no writer can drop a line another writer put there.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { readReviewerRegistry } from "../work-gate/causes/org-health-reviewer-auth.ts";
import { reviewerInstance, subjectMention } from "../review/review-attribution.ts";
import { rows } from "../plugins/rows.ts";
import { listingIsComplete, firstLine } from "../herdr-agents.ts";
import { seatRunKeys } from "../seat/seat-retire-reset.ts";
import { reviewerPathsFrom } from "./reviewer-tokens-and-checkouts.ts";
import { WAKEABLE, defaultGh } from "./exit-and-limits.ts";
import { withoutKeys } from "../lib/without-keys.ts";
import { defaultRun, removeReviewCheckout } from "../reviewer/reviewer-gate-sync.ts";
import { codeRepositoryOf } from "../ticket-mode/reviewer-gate/repository-scopes.ts";
import { hasNoAgent, REVIEWER_DEAD_AFTER_TICKS } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import { closeReviewer } from "../ticket-mode/reviewer-gate/reviewer-workspaces.ts";
export { closeReviewerAsync, closeReviewer, workspaceIdsOf, workspaceIdsOfAsync } from "../ticket-mode/reviewer-gate/reviewer-workspaces.ts";
import { HANDOFF_STALE_MS } from "../ticket-mode/seat-prompt/handoff-queue.ts";
export { FYI_STALE_MS, HANDOFF_QUEUE_FILE, HANDOFF_STALE_MS, declaresDecision, deliveredId, dropHandoffs, handoffId, handoffQueuePath, isLeadSeat, ledgerPathFrom, queueHandoff, readHandoffs, sessionsFile } from "../ticket-mode/seat-prompt/handoff-queue.ts";

/**
 * `absentTicks` counts complete listings that lacked it; `absentNoted` is the last thing written to the absences ledger about it, so a state that does not change writes one line and not one per tick. `duplicateNoted` is how many agentless duplicates the ledger last said it saw (#3482).
 */
export type ReviewerInstance = {spawnedAt: number, absentTicks?: number, absentNoted?: string, duplicateNoted?: number};

/** `listingIsComplete` moved to `./herdr-agents.ts` (#2747), which `claim-stall.ts` needs too; imported above and re-exported below. */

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
 * The reviewer teardown with its real dependencies, called by `work-tick` on every tick beside {@link tearDownSpares}
 * and for the same reason: a merge produces no order, so a quiet gate is the tick a finished instance needs ending.
 * Reports and never throws.
 *
 * @param agents the labelled panes on the listing
 * @param ledgerPath the seat's ledger, from which the reviewer registry and logs are located
 * @param say where the progress lines go, stderr by default
 */
export function tearDownReviewers(agents: { label: string; status: string; }[], ledgerPath: string, say: (line: string) => void = (line) => process.stderr.write(line)) {
  try {
    const paths = reviewerPathsFrom(ledgerPath);
    const before = readReviewerRegistry(paths.registry);
    if (Object.keys(before).length === 0 && restoredReviewers(agents, before).length === 0) return;
    const appendTo = (path: string) => (line: object) => writeFileSync(path, `${JSON.stringify(line)}\n`, { flag: "a" });
    const { ended, cleared, registry } = endFinishedReviewers(agents, { registry: before, now: Date.now(),
      run: defaultRun, prState: pullRequestState, removeCheckout: (session, pr, key) => removeReviewCheckout({ session, pr, key }),
      warn: (line) => say(`${line}\n`), record: appendTo(paths.endings), recordAbsence: appendTo(paths.absences),
      endRuns: (session) => endSeatRuns(ledgerPath, session) });
    writeFileSync(paths.registry, `${JSON.stringify(registry)}\n`);
    for (const session of ended) say(`ENDED ${session}: its pull request is no longer open\n`);
    for (const session of cleared) say(`CLEARED ${session}: its pull request is open and it is gone from herdr -- the next tick starts a fresh one\n`);
  } catch (err) {
    say(`reviewer teardown FAILED (${firstLine(err)}): no reviewer instance was ended this tick.\n`);
  }
}

/**
 * `open`, `closed` (merged pulls are closed too) or `null` for anything GitHub would not say -- REST, so the
 * per-tick lookup spends the CORE pool and not the GRAPHQL one the gate already leans on. A pull request of another
 * repository is asked of THAT repository (`key`), and a key the declaration does not list is unreadable, not the primary's.
 *
 * @param pr the pull request's number
 * @param key the repository the pull request is in, empty for the primary one
 */
function pullRequestState(pr: number, key: string = ""): string | null {
  try {
    const repo = codeRepositoryOf(key);
    if (repo === null) return null;
    return rows().pullStateWordOf({ repo, number: pr, run: defaultGh });
  } catch {
    return null;
  }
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
export function endFinishedReviewers(agents: { label: string; status: string; }[], deps: {
        registry: Record<string, ReviewerInstance>; now: number; run: (args: string[]) => string;
        prState: (pr: number, key: string) => string | null; removeCheckout: (session: string, pr: number, key: string) => string | null;
        record: (line: object) => void; warn: (line: string) => void; recordAbsence?: (line: object) => void;
        endRuns?: (session: string) => void;
    }): { ended: string[]; cleared: string[]; registry: Record<string, ReviewerInstance>; } {
  const registry = { ...deps.registry };
  const ended: string[] = [];
  const cleared: string[] = [];
  const restored = restoredReviewers(agents, registry);
  for (const session of [...Object.keys(registry), ...restored]) {
    const instance = reviewerInstance(session);
    const state = reviewedPullRequestState(session, instance, deps);
    if (state === null) continue;
    if (state === "open" && restored.includes(session)) continue;
    const reconciled = state === "open" ? reconcileOpenReviewer({ session, pr: Number(instance?.number), agents, before: registry[session] }, deps) : undefined;
    if (reconciled !== undefined && reconciled !== null) {
      registry[session] = reconciled;
      continue;
    }
    if (reconciled === undefined && !endFinishedReviewer({ session, instance, state, restored: restored.includes(session) }, agents, deps)) continue;
    delete registry[session];
    deps.endRuns?.(session);
    (reconciled === null ? cleared : ended).push(session);
  }
  return { ended, cleared, registry };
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
  const dead = seen.entry === null && !stuck;
  const kept = dead ? null : seen.entry ?? { ...before, absentTicks: REVIEWER_DEAD_AFTER_TICKS - 1, absentNoted: "close-failed" };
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
function endFinishedReviewer({ session, instance, state, restored }: { session: string; instance: { key: string; number: number; } | null; state: string; restored: boolean; }, agents: { label: string; status: string; }[], deps: {
        now: number; run: (args: string[]) => string; removeCheckout: (session: string, pr: number, key: string) => string | null;
        record: (line: object) => void; warn: (line: string) => void;
    }): boolean {
  const pr = instance === null ? null : instance.number;
  const holders = agents.filter((a) => a.label === session);
  const present = holders.length > 0;
  if (present && !holdersMayBeEnded(holders, { restored })) return false;
  if (present && !closeReviewer(session, deps)) return false;
  const left = deps.removeCheckout(session, Number(pr), instance?.key ?? "");
  if (left !== null) {
    deps.warn(`reviewer teardown: "${session}" is finished but its checkout was not removed (${left}) -- retried next tick.`);
    return false;
  }
  deps.record({ session, pr, state, at: new Date(deps.now).toISOString(),
    workspace: present ? "closed" : "already gone", checkout: "removed" });
  if (restored) deps.warn(`reviewer teardown: "${session}" was not registered -- herdr brought it back after an ending -- and PR #${pr} is ${state}.`);
  return true;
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

/**
 * THE RUNS OF A RETIRED SEAT'S CAUSES END WITH IT (agent-org#1392): one RESET line for each cause the seat owns that has a run in the
 * ledger. The ledger stays append-only, so the six deliveries that capped the cause are still there, read before the reset.
 *
 * @param ledgerPath the ledger the runs are read from and appended to
 * @param session the seat whose causes end
 */
export function endSeatRuns(ledgerPath: string, session: string) {
  for (const key of seatRunKeys(session, deliveryCounts(ledgerPath))) writeFileSync(ledgerPath, `${Date.now()}\t${RESET}\t${key}\n`, { flag: "a" });
}

/**
 * The orders worth delivering, given what has already been delivered.
 *
 * THE LEDGER IS KEYED ON `causeKey`, WHICH `work-gate` DERIVES FROM GITHUB STATE ALONE. That is what makes
 * the gate safe to run every two minutes: the same unreviewed PR at the same head produces the same key on
 * every tick, so it wakes a reviewer ONCE and stays quiet until the head moves or the verdict lands. A
 * ledger keyed on anything this script chose -- a timestamp, a counter -- would re-wake on every tick and
 * reproduce the burn it exists to stop.
 *
 * An undelivered cause costs nothing to lose, since the next tick re-derives it from the same state. An author's prompt has no second copy, which is why `deliver`'s refusal path can afford to drop a cause and `prompt-session.ts`'s could not. The delivered line is the receipt: an order stays queued until herdr has accepted it, so a crash between delivering and retiring re-delivers rather than loses.
 *
 * @param orders the derived orders, each with its cause key
 * @param delivered the cause keys already delivered
 */
export function undelivered<T extends {causeKey: string}>(orders: T[], delivered: Set<string>): T[] {
  const seen: Set<string> = new Set();
  return orders.filter((order) => {
    if (delivered.has(order.causeKey) || seen.has(order.causeKey)) return false;
    seen.add(order.causeKey);
    return true;
  });
}

/**
 * One order per line, as `work-gate` writes them. A malformed line is a refusal, never a skipped order.
 *
 * @param text the orders file's content, one JSON order per line
 */
export function parseOrders(text: string): { session: string; causeKey: string; prompt: string; }[] {
  return text.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const order = JSON.parse(line);
    if (typeof order.session !== "string" || typeof order.causeKey !== "string"
      || typeof order.prompt !== "string") {
      throw new Error(`wake: order is missing session/causeKey/prompt: ${line.slice(0, 120)}`);
    }
    return order;
  });
}

/**
 * Is there nothing for this tick to deliver?
 *
 * EXTRACTED SO IT CAN BE PINNED, because getting it wrong is silent in exactly the way this whole change
 * is about. `main` used to exit QUIET on an empty stdin alone -- and the case a queued order exists for is
 * a reviewer busy REVIEWING, which is very often a tick with nothing else outstanding. Reading an empty
 * stdin as an empty org would have held the order back precisely when it was the only work there was,
 * after `prompt-session` had already told its author that something would deliver it.
 *
 * @param orders the derived orders this tick would deliver
 * @param handoffs the authored orders still queued
 */
export function nothingToDeliver(orders: readonly unknown[], handoffs: readonly unknown[]): boolean {
  return orders.length === 0 && handoffs.length === 0;
}

export function staleHandoffs<T extends {queuedAt?: number}>(handoffs: readonly T[], now: number = Date.now()): T[] {
  return handoffs.filter((h) => now - Number(h.queuedAt ?? 0) >= HANDOFF_STALE_MS);
}

/**
 * How long a JUDGMENT cause's answer stands before the question may be asked again.
 *
 * THIS REPLACES "NEVER", AND THE MEASUREMENT IS WHY (2026-09-18, four hours after #1699 shipped it).
 * Six agents sat idle with 22 promotable backlog rows behind an EMPTY Ready queue, because
 * `product-manager/ready-queue-empty/22` had last been delivered at 08:52 and a judgment cause that
 * never expires is a cause that never fires again. The queue then drained, refilled and drained -- three
 * different situations -- while the key stayed byte-identical, because its discriminator is the BACKLOG
 * depth and that barely moves. #1699's claim was that "the causeKey carries the state, so an unchanged
 * key is an unchanged question". For `lane-backlog-unpromoted` that is true. For `ready-queue-empty` it
 * is FALSE: the key carries what is behind the shelf, not what is on it.
 *
 * DURABLE IS NOT ETERNAL, and that is the whole correction. A judgment made about a queue at 08:52 is
 * not evidence about the same queue at 13:00; it is evidence about a morning that has since turned over.
 * So the answer still stands -- for a window long enough that nobody is re-asked while their conclusion
 * is fresh -- and then the question is live again.
 *
 * TWO HOURS, from #1699's own measurement rather than from taste. `orchestrator`'s six futile turns
 * about #1564 spanned exactly two hours at the twenty-minute expiry; one re-ask in that span instead of
 * six keeps all but a sixth of what #1699 bought, and the cost of being wrong is now a two-hour idle
 * window rather than a permanent one. The failure this replaces had no upper bound at all.
 */
export const JUDGMENT_TTL_MS = 2 * 60 * 60 * 1000;

/**
 * How many times each causeKey has been delivered IN ITS CURRENT RUN -- since the last `RESET`, which
 * `endedRuns` writes when a cause stops being emitted. See that function for why a run, and not a time
 * window, is the unit.
 *
 * Still not time-bounded WITHIN a run: the question is "is this cause stuck", and a row re-offered every
 * twenty minutes since yesterday is exactly the case worth seeing. Reading only the live window would
 * report 1 for a cause on its fortieth attempt.
 *
 * A quiet spell also ends a run, which needs the time each key was last delivered.
 *
 * @param path the ledger file
 * @param read how the file is read, `readFileSync` by default
 */
export function deliveryCounts(path: string, read: (p: any, enc: any) => any = readFileSync): Map<string, number> {
  const counts: Map<string, number> = new Map();
  const lastAt: Map<string, number> = new Map();
  let raw;
  try {
    raw = String(read(path, "utf8"));
  } catch (err) {
    if ((err as any)?.code === "ENOENT") return counts;
    throw err;
  }
  for (const line of raw.split("\n")) {
    const text = line.trim();
    if (!text) continue;
    const tab = text.indexOf("\t");
    const key = ledgerKeyOf(tab < 0 ? text : text.slice(tab + 1));
    if (!key) continue;
    if (countMarker(counts, key)) continue;
    const at = tab < 0 ? NaN : Number(text.slice(0, tab));
    counts.set(key, startsNewRun(at, lastAt.get(key)) ? 1 : (counts.get(key) ?? 0) + 1);
    if (Number.isFinite(at)) lastAt.set(key, at);
  }
  return counts;
}

/**
 * Does this delivery begin a new run -- i.e. was nobody told for longer than `RUN_IDLE_RESET_MS`?
 *
 * Extracted from `deliveryCounts`, which reached `complexity` 16 with it inline. An undated line (no
 * timestamp) can never start a run: unknown age is not evidence of silence.
 *
 * @param at when the delivery was made, NaN for a line with no timestamp
 * @param previous when the key was last delivered, undefined if never
 */
function startsNewRun(at: number, previous: number | undefined) {
  if (!Number.isFinite(at) || previous === undefined) return false;
  return at - previous > RUN_IDLE_RESET_MS;
}

/**
 * The causeKey out of what follows a ledger line's timestamp, WHATEVER ELSE THE LINE CARRIES (#2226).
 *
 * A line is `<epochMs>\t<causeKey>[\t<recipient>]`, or `<epochMs>\tRESET\t<causeKey>`,
 * `<epochMs>\tESCALATED\t<causeKey>` or `<epochMs>\tVOIDED\t<causeKey>\t<deliveredAt>` (the three markers). The recipient is
 * evidence and never identity: a reader that took everything after the first tab as the key would count
 * `k\tworker-judge` and `k\tworker-tooling` as two causes, and the dedupe this ledger exists for would go.
 *
 * @param rest what follows a ledger line's timestamp
 */
export function ledgerKeyOf(rest: string): string {
  const fields = rest.split("\t");
  return fields[0] === RESET || fields[0] === ESCALATED || fields[0] === VOIDED ? fields.slice(0, 2).join("\t") : fields[0];
}

/**
 * The three markers, as they bear on a COUNT: returns whether `key` was one (and so is not a delivery).
 *
 * A RESET ENDS A RUN AND STARTS THE COUNT AGAIN AT ZERO, rather than removing anything. The ledger stays append-only, so what happened is
 * still readable -- six deliveries, a reset, then two more says something a bare `2` cannot. An ESCALATED line is an alarm, not a delivery
 * (see `escalatedKeys`). A VOIDED line is a delivery that DID NOT HAPPEN (#2470): the count goes back to where it was, so the re-send that
 * follows a restart replaces the killed delivery in the run instead of being a seventh of a six-delivery breaker.
 *
 * @param counts the delivery count of each key, changed in place
 * @param key the ledger key of one line
 */
function countMarker(counts: Map<string, number>, key: string): boolean {
  if (key.startsWith(`${RESET}\t`)) counts.set(key.slice(RESET.length + 1), 0);
  else if (key.startsWith(`${VOIDED}\t`)) {
    const voided = key.slice(VOIDED.length + 1);
    counts.set(voided, Math.max(0, (counts.get(voided) ?? 0) - 1));
  } else return key.startsWith(`${ESCALATED}\t`);
  return true;
}

/**
 * The marker that ends a run of deliveries. A ledger line is `<epochMs>\tRESET\t<causeKey>`.
 *
 * WHY A MARKER AND NOT A DELETION: this ledger is the only record of what the org was told and when, and
 * the 2026-09-18 incident was diagnosed by reading it. Rewriting history to fix a counter would have
 * removed the evidence for the next diagnosis.
 */
export const RESET = "RESET";

/**
 * The marker that says a delivery NEVER ARRIVED (#2470). A ledger line is `<epochMs>\tVOIDED\t<causeKey>\t<deliveredAt>`, and it takes back
 * the delivery stamped `deliveredAt`: the cause is offered again on the next tick as if that delivery had not happened, and the run's
 * count does not include it. APPEND-ONLY, like every other marker, because this ledger is the only record of what the org was told and a
 * rewrite would remove the evidence for the diagnosis that wrote it.
 */
export const VOIDED = "VOIDED";

/**
 * The marker that says a run's breaker trip has been ESCALATED. A ledger line is `<epochMs>\tESCALATED\t<causeKey>`.
 *
 * WHY THE LEDGER: it is already the append-only record of what the org was told, `RESET` already ends a run in it,
 * and a marker beside `RESET` costs no `gh` call. The alternative -- reading the label's removal from the row's
 * events -- costs a call per escalated row per tick and cannot tell the gate's own removal from a person's.
 */
export const ESCALATED = "ESCALATED";

/**
 * How long a run of deliveries may stand before a quiet spell ends it by itself.
 *
 * THE RESET THAT `endedRuns` CANNOT GIVE A STANDING ROW. A run ends when a cause STOPS BEING EMITTED --
 * which worked while `lane-backlog-unpromoted` was keyed on a COUNT (`.../ceo/3`), because any row
 * entering or leaving the lane changed the key, ended that run and reset the counter as a side effect.
 *
 * #1799 was right that the count key re-litigated a judgment every time an unrelated row moved, and
 * 2026-09-20's fix re-keyed it per row (`.../row-1234`). THE CHURN THAT WAS REMOVED WAS ALSO THE THING
 * KEEPING THE COUNTER FRESH. A per-row key is stable for as long as the row exists, so the run never
 * ends, `MAX_DELIVERIES` is reached once and the cause is silent FOREVER.
 *
 * Measured 2026-09-21: `ceo/lane-backlog-unpromoted/row-1234` -- 6 deliveries, ZERO resets, capped and
 * unreachable, while the old count-keyed entries in the same ledger carry RESETs throughout. One fix
 * created the other's failure, in the same file, one day apart.
 *
 * SO A RUN ALSO ENDS ON TIME. Not on the cause going away -- on nobody having been told for this long.
 * It is TWICE `JUDGMENT_TTL_MS`, so it can only fire after the cause has had a whole extra window in which
 * to be re-offered and was not: it measures DELIVERY silence, not cause silence.
 *
 * IT WAS EQUAL TO `JUDGMENT_TTL_MS` FOR A WHILE, WHILE THIS SENTENCE CLAIMED "DELIBERATELY LONGER" (#2227).
 * A judgment cause is re-offered on the first tick whose gap REACHES the TTL, and the reset needs a gap
 * that STRICTLY EXCEEDS this number -- so a gap of exactly two hours re-offered the cause AND failed to
 * reset the run. On a tick grid that divides two hours (the shipped timer is every two minutes) every gap
 * lands on that boundary and the breaker trips after six; add a minute of drift and each gap resets the
 * run, so a standing judgment cause NEVER escalated. Same cause, same wait, opposite outcomes, decided by
 * `7200000` against `7200001`. The direction taken is the one the sentence promised, not the opposite: a
 * reset SHORTER than the TTL would make every re-offer a new run and the breaker decorative for the
 * judgment half of `CAUSES`. It is derived from `JUDGMENT_TTL_MS` rather than written as a second number
 * so the two cannot be edited apart, and `wake.test.ts` pins the relationship on the boundary.
 *
 * WHAT A HEALTHY STANDING WAIT NOW COSTS: a judgment cause whose state never changes is offered every
 * two hours and escalates to `ceo` (`answer:ceo`, #2636) on its sixth delivery, about ten hours after its first, whatever
 * the tick grid does. Before this it did so only on a lucky grid. That is the breaker working as
 * `MAX_DELIVERIES` describes -- an answer given six times and not acted on is worth `ceo`'s attention.
 *
 * This does not weaken the breaker. A cause that is genuinely stuck still trips after six, still
 * escalates to `ceo`, and still costs at most three deliveries an hour.
 */
export const RUN_IDLE_RESET_MS = 2 * JUDGMENT_TTL_MS;

