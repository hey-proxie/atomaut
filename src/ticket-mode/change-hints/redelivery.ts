/**
 * A DELIVERY THAT FAILED IS ASKED FOR AGAIN (HEY-414). GitHub does not send one again by itself. The receiver faces the internet and holds no GitHub credential, so the board does the asking, with the
 * scheduler App the webhook belongs to; the receiver's own ledger, on the same host, says what arrived. GitHub keeps a delivery's GUID over a redelivery, so a double is queued once.
 */
import { readFile } from "node:fs/promises";

import { STORED_EVENTS } from "../../event-receiver/event-receiver-program.ts";
import type { Call, Delivery } from "../../event-tunnel.types.ts";
import { failedDeliveries, realFetch, redeliver } from "../../event-tunnel/event-tunnel-program.ts";
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { AskForGiven, KnownDeliveries, Look, Memory, RedeliveryDependencies, RedeliveryLookDependencies } from "./redelivery.types.ts";
import type { Stop } from "./start.types.ts";

/** How often failed deliveries are looked for. */
export const REDELIVERY_LOOK_MS = 60_000;
/** A delivery older than this is left: the board's polls have found the change by now. */
const MAX_AGE_MS = 3_600_000;
/** The least time between two requests for one delivery. */
const ASK_AGAIN_MS = 300_000;
/** The most attempts of one delivery, the first send included. */
const MAX_ATTEMPTS = 3;
/** The most requests one look makes. */
export const MAX_ASKS_PER_LOOK = 20;
/** A status below this is the receiver's own refusal, which another send would meet again. */
const SERVER_FAILURE = 500;
const MS_PER_SECOND = 1000;

/**
 * Looks for failed deliveries every {@link REDELIVERY_LOOK_MS}, the first time one such wait after the start, and returns what stops it. With no App it says once why nothing is asked for.
 * @param dependencies the App, the queue, the log, the clock and the timer
 */
export function startRedelivery(dependencies: RedeliveryDependencies): Stop {
  if (dependencies.app === null) {
    dependencies.log("change hints: failed deliveries are not asked for again: `github.identity.scheduler` declares no GitHub App, and only an App's own credential can list and redeliver them");
    return () => {};
  }
  const look = redeliveryLook({ ...dependencies, app: dependencies.app });
  return dependencies.schedule(() => void look(), REDELIVERY_LOOK_MS);
}

/**
 * One look at a time. A failure is logged once until a look succeeds, and never leaves this function.
 * @param dependencies as {@link startRedelivery}'s, with an App
 */
export function redeliveryLook(dependencies: RedeliveryLookDependencies): Look {
  const memory: Memory = { asked: new Map(), state: new Set() };
  return async () => {
    if (memory.state.has("looking")) return;
    memory.state.add("looking");
    const looked = await attemptAsync(() => askForMissing(dependencies, memory));
    memory.state.delete("looking");
    if (looked.ok) return void memory.state.delete("failing");
    if (!memory.state.has("failing")) dependencies.log(`change hints: failed deliveries could not be asked for again: ${messageOf(looked.error)}`);
    memory.state.add("failing");
  };
}

async function askForMissing(dependencies: RedeliveryLookDependencies, memory: Memory): Promise<void> {
  const { app, fetch = realFetch, now } = dependencies;
  const call: Call = { fetch, app, privateKey: await readFile(app.keyPath, "utf8"), now: Math.floor(now() / MS_PER_SECOND) };
  const failed = await failedDeliveries(call);
  const stored = await storedIds(`${dependencies.queuePath}.seen`);
  forgetOld(memory.asked, now());
  const missing = missingOf(failed, { stored, asked: memory.asked, now: now() });
  for (const delivery of missing) await askFor(delivery, { call, memory, dependencies });
}

/** Asks for `delivery` with `call`, noted in `memory` first so that a request that fails is not made again at once, and says so through the log of `dependencies`. */
async function askFor(delivery: Delivery, { call, memory, dependencies }: AskForGiven): Promise<void> {
  memory.asked.set(delivery.guid, dependencies.now());
  await redeliver(call, delivery.id);
  dependencies.log(`change hints: asked GitHub to send ${delivery.event} ${delivery.guid} again (it got ${delivery.statusCode})`);
}

/**
 * The delivery to ask for, one for each GUID that is missing: its newest attempt, when that failed on our side, its event is stored, its first attempt is under an hour old, the receiver has not stored it,
 * and it has been tried fewer than {@link MAX_ATTEMPTS} times and not asked for lately.
 * @param listed the failed attempts, newest first
 * @param known what the receiver stored, what was asked for, and the clock
 * @param known.stored the delivery ids the receiver stored
 * @param known.asked when each GUID was last asked for
 * @param known.now the clock's reading
 */
function missingOf(listed: readonly Delivery[], { stored, asked, now }: KnownDeliveries): Delivery[] {
  const attempts = Map.groupBy(listed, ({ guid }) => guid);
  return [...attempts].filter(([guid, tries]) => !stored.has(guid) && !asked.has(guid) && isWorthAsking(tries, now))
    .map(([, [newest]]) => newest).slice(0, MAX_ASKS_PER_LOOK);
}

function isWorthAsking(tries: readonly Delivery[], now: number): boolean {
  const [newest] = tries;
  const first = Math.min(...tries.map(({ deliveredAt }) => Date.parse(deliveredAt)));
  return tries.length < MAX_ATTEMPTS && newest.statusCode >= SERVER_FAILURE && STORED_EVENTS.includes(newest.event) && now - first < MAX_AGE_MS;
}

function forgetOld(asked: Map<string, number>, now: number): void {
  for (const [guid, at] of asked) if (now - at >= ASK_AGAIN_MS) asked.delete(guid);
}

/** The delivery ids in the receiver's ledger at `path`; none before the receiver has stored its first. */
async function storedIds(path: string): Promise<ReadonlySet<string>> {
  const text = await ledgerText(path);
  return new Set(text.split("\n"));
}

/** The text of the receiver's ledger at `path`; empty before the receiver has stored its first. */
async function ledgerText(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}
