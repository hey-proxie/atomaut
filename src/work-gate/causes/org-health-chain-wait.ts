import { subjectRef } from "../../review/review-attribution.ts";
import { machineryFlagOn } from "../../org-health/fleet-build-readings.ts";
import { MAX_TICK_GAP_MS } from "../../blocking-impact.ts";
import type { BlockingOrder } from "../../blocking-impact/gate-orders.types.ts";
import { brokenChecks } from "../../pulls/red-pr.ts";
import { declaredWaitsOf, isItemWait, waitItemOf } from "../../holds/wait-condition.ts";
import { readJsonObject } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import { writeJsonObject } from "../../claims/claim-stall.ts";
import { CONFLICT_STATE, conflictStateOf } from "../pr-state.ts";
import { sessionOf } from "../vocabulary.ts";
import type { BlockedItem, BrokenChain, BrokenChainsInput, ChainAdvance, ChainEpisode, ChainEscalationOptions, ChainMove, ChainMoveResult, ChainRecordInput, ChainRecordPath, ChainStep, ChainWait, ChainWaitOrdersInput, ChainWaitsOfInput, NoteChainWaitInput, StepChainInput } from "../org-health-chain-wait.types.ts";

/**
 * The machinery flag that lets the gate wake a holder waiting on a blocked pull request. It is off by default, in `machinery-canary.json`.
 */
export const CHAIN_WAIT_FLAG = "queue.chainWaitWake";

export const CHAIN_WAIT_FILE = "chain-waits.json";

/** How long a chain stands before its holder is woken, and again before it is escalated: the row's figure. */
export const CHAIN_WAIT_MINUTES = 30;

export const CHAIN_WAIT_ESCALATION_SESSION = "orchestrator";

const CHAIN_WAIT_MS = CHAIN_WAIT_MINUTES * 60 * 1000;

/**
 * The repository an item is in, as `waitItemOf` reads it: empty for the home tracker's, whose bare `#n` carries none.
 * @param raw the item as the tick read it
 */
const repositoryOf = (raw: any): string => (raw?.repoKey && raw.repo ? String(raw.repo) : "");

const refOf = (raw: any): string => `${repositoryOf(raw)}#${Number(raw?.number)}`;

const display = (item: any): string => `${repositoryOf(item) === "" ? "" : repositoryOf(item)}#${Number(item.number)}`;

/**
 * THE ONE PLACE THE GATE ASKS FOR CHAIN WAITS: the orders this tick owes. FLAG OFF reads nothing, writes nothing and returns none. Never throws. A record that cannot be written returns NO order, because a wake
 * whose memory was lost would be sent again on the next tick, which is the repeat this exists to stop.
 * @param input the tick's pull requests, rows, state directory, canary state, clock and log
 * @param input.prs the pull requests the gate listed
 * @param input.rows the rows the gate was handed
 * @param input.stateDir the directory the chain record is kept in
 * @param input.state the canary state the machinery flags are read from
 * @param input.now the tick's time, in milliseconds
 * @param input.log where the tick's log lines go
 */
export function chainWaitOrders({ prs, rows, stateDir, state, now, log }: ChainWaitOrdersInput): BlockingOrder[] {
  if (!machineryFlagOn(state, CHAIN_WAIT_FLAG)) return [];
  return recordChainWaits({ prs, rows, stateDir, now, log });
}

function recordChainWaits({ prs, rows, stateDir, now, log }: ChainRecordInput): BlockingOrder[] {
  const path = `${stateDir}/${CHAIN_WAIT_FILE}`;
  try {
    return advanceRecordedChainWaits({ path, prs, rows, now, log });
  } catch (error) {
    log(`chain-wait: no order this tick, the record was not kept (${String((error as Error).message).split("\n", 1)[0]}).\n`);
    return [];
  }
}

function advanceRecordedChainWaits({ path, prs, rows, now, log }: Omit<ChainRecordInput, "stateDir"> & ChainRecordPath): BlockingOrder[] {
  const recorded = readJsonObject(path);
  const isContinuous = typeof recorded.at === "number" && now >= recorded.at && now - recorded.at <= MAX_TICK_GAP_MS;
  const { episodes, moves, broken } = advanceChainWaits(isContinuous ? recorded.episodes ?? {} : {}, chainWaitsOf({ prs, rows }), now);
  writeJsonObject(path, { at: now, episodes });
  for (const { key, minutes } of broken) log(`chain-wait: ${key} is no longer standing after ${minutes} minutes.\n`);
  return moves.map((move) => chainWaitOrder(move, now));
}

/**
 * The order for one move. The discriminator carries the episode's start, so a chain that stands again later is a new order and one that stands on is the same.
 * It reuses the `ready-row-unclaimable` cause, because a new cause is a change to the closed vocabulary.
 * The subject keeps the spelling the ledger's subject parser reads.
 * @param move the move this tick owes
 * @param now the tick's time, in milliseconds
 */
export function chainWaitOrder(move: ChainMove, now: number): BlockingOrder {
  const { wait, since } = move;
  const minutes = Math.max(0, Math.round((now - since) / 60000));
  const slug = `${wait.key.replaceAll(/[^\w.-]+/g, "-")}-${since}`;
  const subject = `pr-${wait.targetRef}`;
  if (move.kind === "wake-holder") {
    const session = wait.session as string;
    return { session, cause: "ready-row-unclaimable", subject, discriminator: slug, prompt: chainWaitWakeText(wait, minutes), causeKey: `${session}/chain-wait/${slug}` };
  }
  return { session: CHAIN_WAIT_ESCALATION_SESSION, cause: "ready-row-unclaimable", subject, discriminator: `${slug}-escalated`,
    prompt: chainWaitEscalationText(wait, { minutes, woken: move.woken }), causeKey: `${CHAIN_WAIT_ESCALATION_SESSION}/chain-wait/${slug}-escalated` };
}

/**
 * What the holder is woken with, once: the chain in a sentence, and the two ways out, the cheaper first.
 * @param wait the chain the holder waits in
 * @param wait.holder the item that waits, as `repo#n`
 * @param wait.holderKind `pull request` or `row`
 * @param wait.target the blocked pull request, as `repo#n`
 * @param wait.reason why the target is blocked, in words
 * @param minutes how long the holder has waited, in whole minutes
 */
export function chainWaitWakeText({ holder, holderKind, target, reason }: ChainWait, minutes: number): string {
  return `your ${holderKind} ${holder} has waited ${minutes} minutes on ${target}, and ${target} is itself blocked: ${reason}. Nothing in this chain moves by itself, because the change you wait on is not being worked. `
    + `Choose now: (1) rebase ${holder} onto its base, regenerate whatever generated file conflicts, and carry on without ${target}; or (2) take ${target}'s change into ${holder} if it is inside your Region, and say on ${target} that you did. `
    + `If the chain is still standing ${CHAIN_WAIT_MINUTES} minutes after this, the gate puts it to ${CHAIN_WAIT_ESCALATION_SESSION}.`;
}

/**
 * What the escalation is woken with: both items named, why the target is blocked, and whether the holder was woken before it.
 * @param wait the chain being escalated
 * @param wait.holder the item that waits, as `repo#n`
 * @param wait.holderKind `pull request` or `row`
 * @param wait.target the blocked pull request, as `repo#n`
 * @param wait.reason why the target is blocked, in words
 * @param wait.session the holder's session label, `null` when it has none
 * @param options the minutes the holder has waited and whether it was woken
 * @param options.minutes how long the holder has waited, in whole minutes
 * @param options.woken whether the holder was woken before this escalation
 */
export function chainWaitEscalationText({ holder, holderKind, target, reason, session }: ChainWait, { minutes, woken }: ChainEscalationOptions): string {
  const before = woken ? `${session} was woken ${CHAIN_WAIT_MINUTES} minutes ago with the choice to rebase or take ${target}'s change in, and the chain is still standing.`
    : "No session is known to hold it, so nobody could be woken with the choice.";
  return `chain wait: ${holderKind} ${holder} has waited ${minutes} minutes on ${target}, which is blocked (${reason}). ${before} `
    + `Decide the direction: have ${holder} rebase and go on without ${target}, take ${target}'s change into ${holder}, or put ${target} to its owner.`;
}

/**
 * PURE. The next episodes and what this tick must do about them. A chain first read now starts its clock and does nothing. One that has stood `CHAIN_WAIT_MINUTES` is put to its holder, once
 * (to the escalation at once when no session is known); one that stood a further `CHAIN_WAIT_MINUTES` after that wake is escalated, once. One not read now is dropped and returned as broken.
 * @param previous the last tick's episodes, `{}` for none or after a gap in observation
 * @param seen the chains read on this tick
 * @param now the tick's time, in milliseconds
 */
export function advanceChainWaits(previous: Record<string, ChainEpisode>, seen: readonly ChainWait[], now: number): ChainAdvance {
  const episodes: Record<string, ChainEpisode> = {};
  const moves: ChainMove[] = [];
  // eslint-disable-next-line clean-code/max-block-statements -- the continue form is what prefer-continue asks for, and moving the two writes into a helper would mutate a parameter
  for (const wait of seen) {
    const step = stepChainWait({ previous, episodes, wait, now });
    if (step === null) continue;
    episodes[wait.key] = step.episode;
    moves.push(...step.moves);
  }
  return { episodes, moves, broken: brokenChainsOf({ previous, episodes, now }) };
}

function stepChainWait({ previous, episodes, wait, now }: StepChainInput): ChainStep | null {
  if (Object.hasOwn(episodes, wait.key)) return null;
  const prior = Object.hasOwn(previous, wait.key) ? previous[wait.key] : { since: now, woke: null, escalated: false };
  const move = nextChainMove(prior, wait, now);
  return { episode: move === null ? prior : move.episode, moves: move === null ? [] : [move.move] };
}

function brokenChainsOf({ previous, episodes, now }: BrokenChainsInput): BrokenChain[] {
  return Object.entries(previous).filter(([key]) => !Object.hasOwn(episodes, key)).map(([key, { since }]) => ({ key, minutes: Math.max(0, Math.round((now - since) / 60000)) }));
}

/**
 * PURE. The move a standing chain owes this tick, or `null`. A holder with no session is escalated at once, because nobody could take the choice.
 * @param prior the chain's episode so far
 * @param wait the chain as this tick read it
 * @param now the tick's time, in milliseconds
 */
function nextChainMove(prior: ChainEpisode, wait: ChainWait, now: number): ChainMoveResult | null {
  if (prior.escalated) return null;
  if (prior.woke === null && now - prior.since >= CHAIN_WAIT_MS) {
    if (wait.session === null) return { episode: { ...prior, woke: now, escalated: true }, move: { kind: "escalate", wait, since: prior.since, woken: false } };
    return { episode: { ...prior, woke: now }, move: { kind: "wake-holder", wait, since: prior.since } };
  }
  if (prior.woke !== null && now - prior.woke >= CHAIN_WAIT_MS) return { episode: { ...prior, escalated: true }, move: { kind: "escalate", wait, since: prior.since, woken: true } };
  return null;
}

/**
 * PURE. Every holder, among the pull requests and rows handed over, waiting on a blocked pull request. One chain per (holder session, target): a pull request and the row it closes that
 * declare the same wait are one chain. A holder waiting on itself is not one. Nothing clears a chain, because the holder waits on a change nobody is working.
 * @param input the tick's pull requests and rows
 * @param input.prs the pull requests the gate listed
 * @param input.rows the rows handed over
 */
export function chainWaitsOf({ prs, rows }: ChainWaitsOfInput): ChainWait[] {
  const blocked = blockedItemsOf(prs);
  const found = new Map<string, ChainWait>();
  const holders = [...prs.map((raw) => ({ raw, kind: "pr" as const })), ...rows.map((raw) => ({ raw, kind: "row" as const }))];
  for (const { raw, kind } of holders) {
    const waits = declaredWaitsOf(waitItemOf(raw, kind)).waits;
    for (const wait of waits) {
      noteChainWait({ raw, kind, wait, blocked, found });
    }
  }
  return found.values().toArray();
}

function blockedItemsOf(prs: ChainWaitsOfInput["prs"]) {
  const blocked = new Map<string, BlockedItem>();
  for (const raw of prs) {
    const reason = blockedReasonOf(raw);
    if (reason !== null) blocked.set(refOf(raw), { raw, reason });
  }
  return blocked;
}

function noteChainWait({ raw, kind, wait, blocked, found }: NoteChainWaitInput): void {
  const isNotSettled = !isItemWait(wait) || (wait.state !== "merged" && wait.state !== "closed");
  if (isNotSettled) return;
  const target = blocked.get(`${wait.repo ?? ""}#${wait.number}`);
  if (target === undefined || target.raw === raw) return;
  const session = sessionOf(raw);
  const key = `${session ?? `${kind}:${refOf(raw)}`}->${refOf(target.raw)}`;
  if (found.has(key)) return;
  found.set(key, { key, holder: display(raw), holderKind: kind === "pr" ? "pull request" : "row", session, target: display(target.raw), targetRef: subjectRef(target.raw.repoKey, target.raw.number), reason: target.reason });
}

/**
 * PURE. Why a pull request is not moving, or `null` when it is not blocked. The three are the states a person must act on; a pull request still waiting for its checks is not one.
 * The two red jobs of a hold are the hold speaking, not a pull request nobody is working.
 * @param pr the pull request as the tick read it
 */
export function blockedReasonOf(pr: any): string | null {
  if (pr?.reviewDecision === "CHANGES_REQUESTED") return "a reviewer requested changes";
  if (conflictStateOf(pr) === CONFLICT_STATE.CONFLICTING) return "it conflicts with its base";
  const red = brokenChecks(pr).map((check) => check.name);
  return red.length === 0 ? null : `its checks are red (${red.slice(0, 3).join(", ")})`;
}
