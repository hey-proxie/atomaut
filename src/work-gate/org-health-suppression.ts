/**
 * A leaf: it imports nothing but the host's state-path helper and `withoutKeys`, so `work-gate.ts` can import it.
 */

import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { stateEntryPath } from "../host/host-config.ts";
import { withoutKeys } from "../lib/without-keys.ts";

const HOUR_MS = 3_600_000;
/** How long a (class, key) that was let through is not let through again. */
export const WINDOW_MS = 6 * HOUR_MS;
/** How often a digest with content rides an order. A quiet hour has no content and costs nothing. */
export const DIGEST_EVERY_MS = HOUR_MS;
/** Distinct keys of one digest class inside the window above which it crosses to a wake: ordinary churn stays below it, so this fires on a storm. */
export const CHURN_BOUND = 12;
/** The only session this module quiets. */
export const QUIETED_SESSION = "ceo";
/** `off` in this variable restores the old behaviour, every order waking: the rollback that needs no revert. */
export const SWITCH_ENV = "A11IGN_ORG_HEALTH_SUPPRESSION";
const LOG_CAP_BYTES = 1_000_000;
const KEY_SHOWN_CHARS = 120;

const PAGE = Object.freeze({ severity: "page" });
const DIGEST = Object.freeze({ severity: "digest", bound: CHURN_BOUND });

/**
 * THE TABLE: every class an `org-health` order can carry (the `causeKey` text between `org-health/` and its first `@`, `/` or `:`), declared once.
 * `page` = a decision or an act today, rare, and missing it costs an idle org, a spent pool, a leaking fleet or a ruling not taken. `digest` = a list that has a first reader or an owner ordered by
 * name, where `ceo` reading it again adds a turn and not a decision.
 *
 * Why some of them page: `review-gated-unasked`, because the reviewer is the one seat that clears it and nobody asked; `repository-unread-past-sweep`, because nothing else says that its pull requests wait unseen;
 * `claim-refusal-storm`, because the storm blocks the worker that would fix it; `hold-on-idle-row` and `machinery-canary`, because each is one decision to take, under a key that stays the same;
 * `session-pr-classed-outside`, because it is an identity defect that otherwise wakes nobody; `suppression-expired`, because a released order must not be held again.
 *
 * Why some of them wait for the digest: `tick-record-unwritten`, because the tick retries by itself; `tick-wall-high`, because it is a trend read daily; `flag-without-a-switch`, because `product-manager` reads it first and files each row;
 * `queue-entry-no-run` and `queue-head-age`, because a queue that stays stuck also pages `no-merge-while-work-exists`; `required-red-on-5xx` and `manual-reruns`, because they are counts and not something to act on.
 */
export const ORG_HEALTH_CLASSES: Readonly<Record<string, { severity: "page"; } | { severity: "digest"; bound: number; }>> = Object.freeze({
  "no-merge-while-work-exists": PAGE,
  "red-pr-unattended": PAGE,
  "review-gated-unasked": PAGE,
  "ready-row-refused": PAGE,
  "primary-not-at-main": PAGE,
  "primary-milestone-idle": PAGE,
  "fleet-idle-while-work-waits": PAGE,
  "copies-drifted": PAGE,
  "team-access-drifted": PAGE,
  "repository-unread-past-sweep": PAGE,
  "fleet-auto-off-refusing": PAGE,
  "release-run-failed": PAGE,
  "release-behind-main": PAGE,
  "fleet-build-mixed-over-4h": PAGE,
  "api-pool-low": PAGE,
  "node-cannot-strip": PAGE,
  "github-incident": PAGE,
  "pane-stopped-at-a-prompt": PAGE,
  "class-repeat": PAGE,
  "claim-refusal-storm": PAGE,
  "hold-on-idle-row": PAGE,
  "ruling-not-taken": PAGE,
  "machinery-canary": PAGE,
  "session-pr-classed-outside": PAGE,
  "suppression-expired": PAGE,
  "overdue": DIGEST,
  "runner-behind-newest-release": DIGEST,
  "order-deferred-too-long": DIGEST,
  "stale-wait": DIGEST,
  "stale-wait-order": DIGEST,
  "held-on-satisfied-order": DIGEST,
  "umbrella-edge-order": DIGEST,
  "scope-added-mid-row": DIGEST,
  "idle-with-open-rows": DIGEST,
  "row-shelved-against-the-pr-that-waits-on-it": DIGEST,
  "row-without-exactly-one-state": DIGEST,
  "wait-without-reason": DIGEST,
  "board-disagrees-with-reality": DIGEST,
  "tick-record-unwritten": DIGEST,
  "tick-wall-high": DIGEST,
  "flag-without-a-switch": DIGEST,
  "queue-entry-no-run": DIGEST,
  "queue-head-age": DIGEST,
  "required-red-on-5xx": DIGEST,
  "manual-reruns": DIGEST,
});

type Suppression = { at: number, class: string, key: string, count: number, why: string };
type Pending = { class: string, key: string, count: number, lastAt: number };
type State = { delivered: Record<string, number>, counts: Record<string, number>, seen: Record<string, Record<string, number>>, crossed: Record<string, boolean>,
           pending: Record<string, Pending>, digestRodeAt: number | null };

export const emptyState = (): State => ({ delivered: {}, counts: {}, seen: {}, crossed: {}, pending: {}, digestRodeAt: null });

/**
 * @param order the order to test
 * @returns is it an `org-health` order to the session this module quiets
 */
const isQuieted = (order: any): boolean => order?.cause === "org-health" && order?.session === QUIETED_SESSION && classAndKeyOf(order.causeKey) !== null;

/**
 * @param causeKey the order's causeKey
 * @returns `null` for a causeKey that is not an `org-health` one
 */
export function classAndKeyOf(causeKey: string): { class: string; key: string; } | null {
  const rest = /\/org-health\/(.*)$/s.exec(causeKey)?.[1];
  if (rest === undefined) return null;
  const cut = rest.search(/[@/:]/);
  return cut === -1 ? { class: rest, key: "" } : { class: rest.slice(0, cut), key: normalisedKey(rest.slice(cut + 1)) };
}

/**
 * The subject set, normalised: ISO timestamps and hour buckets dropped (a pool's reset time is not another pool), the member list sorted, ids kept.
 * @param raw the key text, its members separated by commas
 */
export function normalisedKey(raw: string): string {
  const members = raw.replaceAll(/\d{4}-\d{2}-\d{2}T[\d:.]*Z?/g, "").split(",").map((m) => m.replace(/[@/:]+$/, "")).filter((m) => m !== "");
  return members.sort().join(",");
}

/**
 * @param state the state whose pending suppressions would ride
 * @param now the time the tick runs at
 * @returns does a digest with content ride now
 */
const digestDue = (state: State, now: number): boolean => Object.keys(state.pending).length > 0 && (state.digestRodeAt === null || now - state.digestRodeAt >= DIGEST_EVERY_MS);

/**
 * @param dir the host's state directory
 * @returns the three entries, in the host's state directory
 */
export const suppressionPaths = (dir: string): { state: string; log: string; digest: string; } => ({ state: join(dir, "org-health-suppression.json"), log: join(dir, "org-health-suppressed.ndjson"), digest: join(dir, "org-health-digest.md") });

/**
 * The tick's one call: quiet the `org-health` orders to `ceo`, ride the digest on the first order `ceo` still receives, and write what was kept. Returns the orders to deliver.
 * Never throws: on any failure the orders come back unchanged and the failure is said on stderr, because a state that cannot be written is a fault the tick should repeat, not hide.
 * @param orders the orders this tick found
 * @param options the clock, the state directory, the log and the environment, each defaulted
 * @param options.now the time the tick runs at
 * @param options.dir the host's state directory
 * @param options.log where a failure is said; stderr by default
 * @param options.env the environment, read for the switch that turns suppression off
 */
export function quietOrgHealth(orders: any[], { now = Date.now(), dir = stateEntryPath(""), log = (line) => process.stderr.write(line), env = process.env }: { now?: number; dir?: string; log?: (line: string) => void; env?: Record<string, string | undefined>; } = {}): any[] {
  if (env[SWITCH_ENV] === "off") return orders;
  return quietedOrdersOrAll({ orders, now, dir, log });
}

function quietedOrdersOrAll({ orders, now, dir, log }: { orders: Parameters<typeof quietOrgHealth>[0]; now: number; dir: string; log: (line: string) => void; }): ReturnType<typeof quietOrgHealth> {
  try {
    return suppressAndRide({ orders, now, dir, log });
  } catch (error) {
    log(`org-health-suppression: could not run (${String((error as any)?.message ?? error).split("\n", 1)[0]}) -- every order is delivered this tick.\n`);
    return orders;
  }
}

function suppressAndRide({ orders, now, dir, log }: { orders: Parameters<typeof quietOrgHealth>[0]; now: number; dir: string; log: (line: string) => void; }): ReturnType<typeof quietOrgHealth> {
  const paths = suppressionPaths(dir);
  const applied = applySuppression(readState(paths.state, log), orders, now);
  const ridden = ridingDigest({ state: applied.state, orders: applied.delivered, now, where: { log: paths.log } });
  persist(paths, ridden.state, { suppressed: applied.suppressed, digest: ridden.digest, now });
  return ridden.orders;
}

/**
 * Writes each suppression to the log file, and never to stderr: a line repeated every tick is reported as a fault of its own.
 * @param paths the three state entries
 * @param paths.state the state file
 * @param paths.log the suppression log
 * @param paths.digest the digest file
 * @param state the state the tick leaves
 * @param options what the tick suppressed, the digest it rode if any, and the time
 * @param options.suppressed the suppressions of this tick
 * @param options.digest the digest this tick rode, or `null` to build one from the state
 * @param options.now the time the tick runs at
 */
function persist(paths: { state: string; log: string; digest: string; }, state: State, { suppressed, digest, now }: { suppressed: Suppression[]; digest: string | null; now: number; }) {
  mkdirSync(dirname(paths.state), { recursive: true });
  if (suppressed.length > 0) {
    appendFileSync(paths.log, suppressed.map((s) => JSON.stringify({ ...s, at: new Date(s.at).toISOString() })).join("\n") + "\n");
    capLog(paths.log);
  }
  const text = digest ?? digestText(state, now, { log: paths.log });
  if (text !== null) writeFileSync(paths.digest, `${text}\n`);
  writeFileSync(`${paths.state}.tmp`, JSON.stringify(state));
  renameSync(`${paths.state}.tmp`, paths.state);
}

/**
 * THE DIGEST: classes, keys and counts with a pointer to the log, never pasted content. `null` for a quiet window (nothing suppressed since the last one), which is no digest and no wake.
 * @param state the state whose pending suppressions the digest lists
 * @param now the time the digest is written at
 * @param where the log the full lines are in
 * @param where.log the path of the suppression log
 */
export function digestText(state: State, now: number, where: { log: string; }): string | null {
  const entries = Object.values(state.pending);
  if (entries.length === 0) return null;
  const byClass: Map<string, Pending[]> = new Map();
  for (const e of entries) byClass.set(e.class, [...(byClass.get(e.class) ?? []), e]);
  const lines = [...byClass].sort(([a], [b]) => a.localeCompare(b)).map(([cls, es]) => {
    const latest = es.reduce((a, b) => (b.lastAt > a.lastAt ? b : a));
    const shown = latest.key.length > KEY_SHOWN_CHARS ? `${latest.key.slice(0, KEY_SHOWN_CHARS)}...` : latest.key;
    return `- \`${cls}\` (${ORG_HEALTH_CLASSES[cls]?.severity ?? "page"}): ${es.reduce((n, e) => n + e.count, 0)} ticks suppressed over ${es.length} key(s); newest \`${shown || "(whole class)"}\` at ${new Date(latest.lastAt).toISOString()}`;
  });
  return `ORG-HEALTH DIGEST (${new Date(now).toISOString()}): signals that did NOT wake you since the last one. Each line is a class, its suppressed ticks and its newest key; the full lines (class, key, count, time, why) are in \`${where.log}\`.\n${lines.join("\n")}`;
}

/**
 * The log keeps its newest half when it passes the cap, so a standing signal cannot fill the disk.
 * @param path the suppression log
 */
function capLog(path: string) {
  if (statSync(path).size <= LOG_CAP_BYTES) return;
  const lines = readFileSync(path, "utf8").split("\n").filter((line) => line !== "");
  writeFileSync(path, `${lines.slice(Math.floor(lines.length / 2)).join("\n")}\n`);
}

/**
 * @param path the state file
 * @param log where a reason the file could not be read is said
 * @returns the state read, or an empty one when the file is missing or unreadable; an unreadable file is SAID, and the next tick writes a fresh one
 */
function readState(path: string, log: (line: string) => void): State {
  const text = readStateText(path, log);
  return text === null ? emptyState() : stateOfText(text, path, log);
}

function readStateText(path: string, log: (line: string) => void): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    return unreadStateText({ err: error, path, log });
  }
}

function unreadStateText({ err, path, log }: { err: unknown; path: string; log: (line: string) => void; }): null {
  if ((err as any)?.code !== "ENOENT") log(`org-health-suppression: cannot read ${path} (${String((err as any)?.message).split("\n", 1)[0]}) -- starting empty.\n`);
  return null;
}

function stateOfText(text: string, path: string, log: (line: string) => void): State {
  try {
    return { ...emptyState(), ...JSON.parse(text) };
  } catch (error) {
    log(`org-health-suppression: ${path} is not JSON (${String((error as any)?.message).split("\n", 1)[0]}) -- starting empty.\n`);
    return emptyState();
  }
}

/**
 * Append the digest to the FIRST order `ceo` receives, for any reason, when one is due; the gathered digest is then spent. With no order for `ceo` it is kept for the next that comes.
 * `state` is not changed: the state the ride leaves is returned.
 *
 * @param options the state the tick leaves, the orders this tick delivers, the time, and the log the digest points to
 * @param options.state the state the tick leaves
 * @param options.orders the orders this tick delivers
 * @param options.now the time the tick runs at
 * @param options.where the log the digest points to
 * @param options.where.log the path of the suppression log
 * @returns `digest` is the text that rode (or `null`)
 */
export function ridingDigest({ state, orders, now, where }: { state: State; orders: any[]; now: number; where: { log: string; }; }): { orders: any[]; digest: string | null; state: State; } {
  const at = orders.findIndex((o) => o?.session === QUIETED_SESSION);
  const text = digestText(state, now, where);
  if (at === -1 || text === null || !digestDue(state, now)) return { orders, digest: null, state };
  return { orders: orders.map((o, i) => (i === at ? { ...o, prompt: `${o.prompt}\n\n${text}\n` } : o)), digest: text, state: { ...state, pending: {}, digestRodeAt: now } };
}

/**
 * THE DECISION FOR EVERY ORDER OF ONE TICK, from `before`, which is not changed: the state the tick leaves is returned. Pure: no file is touched here.
 * A page class wakes `ceo` only when its (class, key) was not let through inside the window. A digest class wakes it only when its churn has just passed the bound, and a class in no table is loud, never silent.
 * A class that fell to its bound while no tick saw it may cross again on this one, so it is pruned before the decisions.
 * @param before the state the last tick left
 * @param orders the orders this tick found
 * @param now the time the tick runs at
 * @returns every order that is not an `org-health` order to `ceo` is delivered, untouched
 */
export function applySuppression(before: State, orders: any[], now: number): { delivered: any[]; suppressed: Suppression[]; state: State; } {
  const delivered: ReturnType<typeof applySuppression>["delivered"] = [], suppressed: Suppression[] = [];
  let state = withoutFallenClasses(before, now);
  for (const order of orders) {
    state = applyOrder({ order, state, now, delivered, suppressed });
  }
  return { delivered, suppressed, state };
}

function applyOrder({ order, state, now, delivered, suppressed }: { order: Parameters<typeof applySuppression>[1][number]; state: State; now: number; delivered: ReturnType<typeof applySuppression>["delivered"]; suppressed: Suppression[]; }): State {
  const id = isQuieted(order) ? classAndKeyOf(order.causeKey) : null;
  if (id === null) {
    delivered.push(order);
    return state;
  }
  const decided = decide(sighted({ state, cls: id.class, key: id.key, now }), id, now);
  if (decided.verdict === "deliver") return deliverOrder({ order, id, now, state: decided.state, delivered });
  return suppressOrder({ id, now, state: decided.state, why: decided.verdict.why, suppressed });
}

function deliverOrder({ order, id, now, state, delivered }: { order: Parameters<typeof applySuppression>[1][number]; id: { class: string; key: string; }; now: number; state: State; delivered: ReturnType<typeof applySuppression>["delivered"]; }): State {
  const ck = `${id.class}\t${id.key}`;
  delivered.push(order);
  return { ...state, delivered: withEntry(state.delivered, ck, now), counts: withEntry(state.counts, ck, 0) };
}

function suppressOrder({ id, now, state, why, suppressed }: { id: { class: string; key: string; }; now: number; state: State; why: string; suppressed: Suppression[]; }): State {
  const ck = `${id.class}\t${id.key}`;
  const count = (state.counts[ck] ?? 0) + 1;
  const next = { ...state, counts: withEntry(state.counts, ck, count), pending: withEntry(state.pending, ck, { class: id.class, key: id.key, count, lastAt: now }) };
  suppressed.push({ at: now, class: id.class, key: id.key, count, why });
  return next;
}

/**
 * `record` with `key` set to `value`; `record` is not changed. A field of a corrupt state file that is not an object (`"counts": null`) THROWS, so the
 * tick fails open as it always has (every order delivered, "could not run" said, nothing written) instead of writing a repaired state over it.
 * @param record the state field to set in
 * @param key the key to set
 * @param value the value to set it to
 */
function withEntry<T>(record: Record<string, T>, key: string, value: T): Record<string, T> {
  if (record === null || typeof record !== "object") throw new TypeError(`a field of the state is not an object, so \`${key}\` cannot be set in it`);
  return { ...record, [key]: value };
}

/**
 * A class that has fallen back to its bound (or was not seen at all) may cross again. `state` is not changed. PURE.
 * @param state the state to prune
 * @param now the time the tick runs at
 */
function withoutFallenClasses(state: State, now: number): State {
  const digestClasses = [...new Set([...Object.keys(state.seen), ...Object.keys(state.crossed)])].flatMap((cls) => {
    const rule = ORG_HEALTH_CLASSES[cls];
    return rule?.severity === "digest" ? [{ cls, bound: rule.bound }] : [];
  });
  return digestClasses.reduce((next, { cls, bound }) => withFallenUncrossed(withinWindow(next, cls, now), cls, bound), state);
}

/**
 * `state` with `cls` no longer crossed when its window has fallen to `bound`. `state` is not changed. PURE.
 * @param state the state to change
 * @param cls the class
 * @param bound the churn the class falls back to
 */
function withFallenUncrossed(state: State, cls: string, bound: number): State {
  return churnOf(state, cls) <= bound ? { ...state, crossed: withoutKeys(state.crossed, cls) } : state;
}

/**
 * `state` with the keys of `cls` seen outside the window dropped, and `cls` itself when none is left. `state` is not changed. PURE.
 * @param state the state to prune
 * @param cls the class
 * @param now the time the tick runs at
 */
function withinWindow(state: State, cls: string, now: number): State {
  const kept = Object.fromEntries(Object.entries(state.seen[cls] ?? {}).filter(([, at]) => now - at < WINDOW_MS));
  return { ...state, seen: Object.keys(kept).length === 0 ? withoutKeys(state.seen, cls) : { ...state.seen, [cls]: kept } };
}

/**
 * @param state the state to count in
 * @param cls the class
 * @returns the distinct keys of `cls` in `state`'s window
 */
function churnOf(state: State, cls: string): number {
  return Object.keys(state.seen[cls] ?? {}).length;
}

/**
 * `state` with `key` of `cls` seen at `now`. `state` is not changed. PURE.
 * @param options the state to change, the class and the key seen, and the time it was seen
 * @param options.state the state to change
 * @param options.cls the class
 * @param options.key the key seen
 * @param options.now the time it was seen
 */
function sighted({ state, cls, key, now }: { state: State; cls: string; key: string; now: number; }): State {
  return { ...state, seen: { ...state.seen, [cls]: { ...state.seen[cls], [key]: now } } };
}

/**
 * @param state the state the decision starts from
 * @param id the order's class and key
 * @param id.class the order's class
 * @param id.key the order's key
 * @param now the time the tick runs at
 * @returns the decision for one order, and the state it leaves: a digest class's window is pruned, and a crossing is marked. `state` is not changed.
 */
function decide(state: State, { class: cls, key }: { class: string; key: string; }, now: number): { verdict: "deliver" | { why: string; }; state: State; } {
  const rule = ORG_HEALTH_CLASSES[cls] ?? PAGE;
  const ck = `${cls}\t${key}`;
  if (rule.severity === "digest") return decideDigest({ state, cls, now, bound: rule.bound as number });
  const last = state.delivered[ck];
  return { verdict: last !== undefined && now - last < WINDOW_MS ? { why: "inside the window" } : "deliver", state };
}

function decideDigest({ state, cls, now, bound }: { state: State; cls: string; now: number; bound: number; }): { verdict: "deliver" | { why: string; }; state: State; } {
  const pruned = withinWindow(state, cls, now);
  const isCrossing = churnOf(pruned, cls) > bound && !pruned.crossed[cls];
  if (!isCrossing) {
    return { verdict: { why: pruned.crossed[cls] ? "digest class, already crossed" : "digest class" }, state: pruned };
  }
  return { verdict: "deliver", state: { ...pruned, crossed: { ...pruned.crossed, [cls]: true } } };
}
