/**
 * The event gate of a webhook host: which repositories and lanes a tick reads, and which it reports unread because no event named them.
 */
import { homeHostConfig, stateEntryPath } from "../host/host-config.ts";
import { readTickScopes } from "../ticks/tick-scopes.ts";
import type { Scope as TickScope } from "../events/event-queue.types.ts";
import { type Pacing, GRAPHQL_SWEEP_MINUTES, OTHER_SCOPES_MEMORY, readOtherScopesMemory, rememberOtherScopes, scopesToRead } from "./pacing.ts";
import { TICK_SCOPES_ENV, isAmbientRun } from "./reads/read-memo-and-exit.ts";
import type { Scope } from "./vocabulary.ts";

/**
 * (agent-org#1417) THE OTHER REPOSITORIES AN AMBIENT TICK READS, given the pool it left: NONE below the floor (`belowFloor`), the event gate's list
 * otherwise. Between the floor and the reserve they ARE read, so a settled-green pull request in another repository still gets its reviewer order.
 * `readOtherScopes` reads exactly this list, so the rule and the read are one.
 *
 * @param run the run asking; only an ambient run is paced
 * @param tick what the tick could read, and how it is paced
 * @param tick.scopes the repositories the tick could read
 * @param tick.pacing the tick's pacing, read for `belowFloor`
 * @param tick.facts the event gate's facts; omitted, they are read from this host
 */
export function otherScopesForTick(run: object, { scopes, pacing, facts }: { scopes: readonly Scope[]; pacing: Pick<Pacing, "belowFloor">; facts?: GateFacts }): Scope[] {
  return isAmbientRun(run) && pacing.belowFloor ? [] : otherScopesToRead(run, scopes, facts);
}

/**
 * (agent-org#1240) THE OTHER REPOSITORIES A TICK READS. Flag off, a poll tick, or a run that is not the gate's own: all of them. Flag on and a webhook
 * tick: those the event queue named and those due a sweep (`scopesToRead`). Asked from `readOtherScopes`, so the first-wave rehearsal asks it too; it
 * reads the memory and writes nothing, which is why the memory is stamped from the REAL reads by `rememberOtherScopesRead` in `main`.
 *
 * @param run the run asking; the gate applies only to an ambient run
 * @param scopes the repositories the tick could read
 * @param facts the event gate's facts; omitted, they are read from this host
 */
export function otherScopesToRead(run: object, scopes: readonly Scope[], facts?: GateFacts): Scope[] {
  const gate = eventGateOf(run, facts);
  return gate === null ? [...scopes] : scopesToRead({ scopes, ...gate });
}

/** The facts an event gate is decided from: the flag, the host's declaration, the event queue's named scopes (`null`: none, so read all), the memory and the clock. */
export type GateFacts = { on: boolean; webhook: boolean; tickScopesPath: string | undefined; memoryPath: string; nowMs: number; };

/** What an event gate says a tick may read: the repositories it named and the memory of each one's last whole read. */
export type EventGate = { named: readonly TickScope[]; lastReadAt: Readonly<Record<string, number>>; nowMs: number; };

/**
 * (agent-org#1240) THE EVENT GATE THIS TICK APPLIES, or `null` for none: the run is not the gate's own, the host polls, or the event
 * queue's file cannot be read (which reads everything, as a poll tick does). The host's `webhook` declaration is the switch (agent-org#1353: behind `gate.graphqlPacing`, absent from the canary, the
 * gate took a whole read every tick and calls per hour did not fall at the webhook switch); the revert is `"source": "poll"`. `facts` is the test's; omitted, they are read from this host.
 *
 * @param run the run asking; a run that is not ambient has no gate
 * @param facts the test's facts; omitted, they are read from this host
 * @param declaresWebhook whether this host declares webhook events
 */
export function eventGateOf(run: object, facts?: GateFacts, declaresWebhook: () => boolean = webhookMode): EventGate | null {
  if (!isAmbientRun(run)) return null;
  const live = facts ?? (declaresWebhook() ? liveGateFacts() : null);
  if (live === null || !live.on || !live.webhook) return null;
  const named = live.tickScopesPath === undefined ? null : readTickScopes(live.tickScopesPath);
  return named === null ? null : { named, lastReadAt: readOtherScopesMemory(live.memoryPath), nowMs: live.nowMs };
}

/** Whether this host declares `webhook` events. A host whose declaration cannot be read polls, as the tick does, so it records nothing. */
export function webhookMode(): boolean {
  try {
    return homeHostConfig().events?.source === "webhook";
  } catch (error) {
    void error;
    return false;
  }
}

function liveGateFacts(): GateFacts {
  return { on: true, webhook: true, tickScopesPath: process.env[TICK_SCOPES_ENV], memoryPath: stateEntryPath(OTHER_SCOPES_MEMORY), nowMs: Date.now() };
}

/**
 * (agent-org#1417) THE OTHER REPOSITORIES AN EVENT GATE DROPPED, REPORTED unread on an ambient tick. Below the floor they are not read at all, and the
 * paced skip names them (`pacedUnread`), so they are not reported twice: nothing here. Between the floor and the reserve, the gate's own report.
 *
 * @param pacing the tick's pacing, read for `belowFloor`
 * @param asked who is asking, and about which repositories
 * @param asked.run the run asking
 * @param asked.scopes the repositories the tick could read
 * @param asked.facts the event gate's facts; omitted, they are read from this host
 */
export function eventUnreadForTick(pacing: Pick<Pacing, "belowFloor">, { run, scopes, facts }: { run: object; scopes: readonly Scope[]; facts?: GateFacts }): string[] {
  return pacing.belowFloor ? [] : unreadScopes(run, scopes, facts);
}

/**
 * (agent-org#1240) THE OTHER REPOSITORIES THE EVENT GATE DROPPED, each REPORTED unread with its reason, as a paced skip is (`unreadLanes`). Empty where
 * no gate applies: a dropped repository is never silently clean.
 *
 * @param run the run asking
 * @param scopes the repositories the tick could read
 * @param facts the event gate's facts; omitted, they are read from this host
 */
export function unreadScopes(run: object, scopes: readonly Scope[], facts?: GateFacts): string[] {
  const gate = eventGateOf(run, facts);
  if (gate === null) return [];
  const read = new Set(scopesToRead({ scopes, ...gate }).map((scope) => scope.key));
  return scopes.filter((scope) => !read.has(scope.key)).map((scope) => `the lanes of ${scope.code?.repo ?? scope.tracker?.repo ?? scope.key} (no event named it, and it was read less than ${GRAPHQL_SWEEP_MINUTES} minutes ago)`);
}

/**
 * `read()` when `primaryDue`, else every lane `null`: the same answer a refused read gives, so every reader already says it could not read them.
 *
 * @param run the run asking
 * @param home the primary repository's scope, `undefined` when there is none
 * @param options the primary's lane read, the answer when it is skipped, and the event gate's facts
 * @param options.read reads the primary's lanes
 * @param options.skipped the lanes answered when the read is skipped
 * @param options.facts the event gate's facts; omitted, they are read from this host
 */
export function primaryLanes<T extends object>(run: object, home: Scope | undefined, { read, skipped, facts }: { read: () => T; skipped: { [K in keyof T]: null }; facts?: GateFacts }): T | { [K in keyof T]: null } {
  return primaryDue(run, home, facts) ? read() : skipped;
}

/**
 * (agent-org#1240) WHETHER THE PRIMARY'S OWN TRACKER LANES ARE READ THIS TICK: on an event-gated tick, only when an event named the home repository or
 * its last whole read is a sweep old. No gate, or no home repository to name: read, as it always has.
 *
 * @param run the run asking
 * @param home the primary repository's scope, `undefined` when there is none
 * @param facts the event gate's facts; omitted, they are read from this host
 */
export function primaryDue(run: object, home: Scope | undefined, facts?: GateFacts): boolean {
  const gate = eventGateOf(run, facts);
  return gate === null || home === undefined || scopesToRead({ scopes: [home], ...gate }).length > 0;
}

/**
 * (agent-org#1240) Stamps the repositories whose lanes were ALL answered as read now. A refused lane is not a sweep: that repository is due again next tick,
 * and its refusal is already reported PARTIAL. A failed write is said, and the next webhook tick then finds every repository due, which reads whole.
 * `homeKey` is the primary's key when ITS tracker lanes were answered this tick (`primaryLanes`), so its sweep is remembered as the others' are.
 *
 * @param reads each repository's scope and the lanes read for it
 */
export function rememberOtherScopesRead(reads: { scope: Scope; read: { prs: unknown; readyRows: unknown; promotableRows: unknown; chairmanBlocked: unknown; openRows: unknown; }; }[], homeKey: string | null = null): void {
  if (!(webhookMode())) return;
  const answered = reads.filter(({ read }) => [read.prs, read.readyRows, read.promotableRows, read.chairmanBlocked, read.openRows].every((lane) => lane !== null)).map(({ scope }) => scope.key);
  const keys = homeKey === null ? answered : [homeKey, ...answered];
  if (keys.length === 0) return;
  rememberReadTimesOrSay(keys);
}

function rememberReadTimesOrSay(keys: string[]): void {
  try {
    rememberOtherScopes({ path: stateEntryPath(OTHER_SCOPES_MEMORY), keys, nowMs: Date.now() });
  } catch (error) {
    process.stderr.write(`work-gate: the other repositories' read times could not be remembered (${String((error as Error).message).split("\n")[0]}); the next webhook tick reads them all\n`);
  }
}
