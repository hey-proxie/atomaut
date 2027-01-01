// @ts-check
/** module: a run whose last turn the model provider did not answer: it waits, and is told to carry on, instead of reading as a worker that stopped */
import { atRefusalLevel } from "../../herdr-agents/prompt-refusals.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runMembers, updateEach } from "../pool/pool-state.ts";
import { offerToAgentAsync } from "../pool-resume/agent-pane.ts";
import { isStoppedWorking } from "../pool-watch/run-state.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import type { RunSeen } from "./allowance.types.ts";
import { transcriptSaid } from "./allowance/transcript.ts";
import type { HeldRun, ProviderWait, SaidRead, ToldRun } from "./provider-wait.types.ts";

const MINUTE = 60_000;

/**
 * How long the board waits before each time it tells an unanswered run to carry on: 1, 5, 15 and 30 minutes, then hourly, a little under four hours in all.
 * Claude Code has already retried by the time it gives a turn up, so the first wait is a minute, not seconds.
 */
export const PROVIDER_WAITS_MS: readonly number[] = [1, 5, 15, 30, 60, 60, 60].map((minutes) => minutes * MINUTE);

export const PROVIDER_BACK_PROMPT = "The model provider did not answer, which stopped your last turn, so the step you were on may not have run: "
  + "check where your work stands, carry on from there, and check any wait you declared before you declare it again.";

/**
 * Whether the run waits for the model provider, so this pass neither reads it as stopped nor prompts it for anything else. Tells it to carry on when a wait is over.
 * False once every wait is used, and the run is then judged as any stopped run is.
 *
 * @param context the pool's context
 * @param entry the run's entry on the queue
 * @param options the run's agent and its status
 * @param options.place where the run's agent is in herdr
 * @param options.seen the agent's status as herdr reads it
 */
export async function waitOnProvider(context: PoolContext, entry: Entry, { place, seen }: RunSeen): Promise<boolean> {
  if (!isRead(entry, seen)) return false;
  const since = entry.startedAt ?? 0;
  const said = await transcriptSaid(context, entry);
  if (said === null || said.at < since) return false;
  if (!isStillUnanswered(entry, said, since)) return forget(context, entry);
  return isStoppedWorking(seen) && await holdRun(context, entry, { place, since });
}

/**
 * Whether the run's transcript is worth reading. A talk session is a person's, and is left to them.
 * A working run that waits on nothing is not read: its transcript would be looked for before Claude Code has written it.
 * @param entry the run's entry on the queue
 * @param seen the agent's status as herdr reads it
 */
function isRead(entry: Entry, seen: RunSeen["seen"]): boolean {
  return entry.talk !== true && (isStoppedWorking(seen) || entry.providerWait !== undefined);
}

/**
 * Whether the provider has still not answered. A `user` entry after an unanswered turn says nothing either way: the board's own prompt is one, and herdr may still read the agent idle just after it.
 * @param entry the run's entry on the queue
 * @param said the last thing in the run's transcript
 * @param since when the run started: a wait recorded before it was an earlier agent's
 */
function isStillUnanswered({ providerWait }: Entry, said: SaidRead, since: number): boolean {
  return said.unanswered === true || (said.role === "user" && providerWait !== undefined && providerWait.at >= since);
}

/**
 * Forget a wait that is over.
 * @param context the pool's context
 * @param entry the run's entry on the queue
 * @returns false, as the run no longer waits
 */
function forget(context: PoolContext, entry: Entry): false {
  if (entry.providerWait !== undefined) record(context, entry, undefined);
  return false;
}

/**
 * Hold the run through its next wait.
 * @param context the pool's context
 * @param entry the run's entry on the queue
 * @param run where the run's agent is, and when the run started
 * @param run.place where the run's agent is in herdr
 * @param run.since when the run started: a wait recorded before it was an earlier agent's
 * @returns whether the run is still held
 */
async function holdRun(context: PoolContext, entry: Entry, { place, since }: HeldRun): Promise<boolean> {
  const held = entry.providerWait;
  if (held === undefined || held.at < since) return startWait(context, entry);
  if (context.now() - held.at < waitAfter(held)) return true;
  if (held.tries >= PROVIDER_WAITS_MS.length) return false;
  await tellToCarryOn(context, entry, { place, held });
  return true;
}

/**
 * The wait that follows what `held` has been told: after the last try the run has as long as the last wait to answer. PURE.
 * @param held where the run's wait stands
 */
function waitAfter(held: ProviderWait): number {
  return PROVIDER_WAITS_MS[held.tries] ?? PROVIDER_WAITS_MS.at(-1) ?? 0;
}

/**
 * Record a first wait, and say so.
 * @param context the pool's context
 * @param entry the run's entry on the queue
 * @returns true, as the run is held
 */
function startWait(context: PoolContext, entry: Entry): true {
  record(context, entry, { at: context.now(), tries: 0 });
  log(`${nameOf(entry)}: the model provider did not answer its last turn, so it waits and is told to carry on, not ended`);
  return true;
}

async function tellToCarryOn(context: PoolContext, entry: Entry, { place, held }: ToldRun): Promise<void> {
  const tries = held.tries + 1;
  record(context, entry, { at: context.now(), tries });
  const refused = await offerToAgentAsync(context, place, PROVIDER_BACK_PROMPT);
  log(refused === null
    ? `${nameOf(entry)}: told to carry on after the model provider did not answer (${tries} of ${PROVIDER_WAITS_MS.length})`
    : atRefusalLevel(`${nameOf(entry)} could not be told to carry on: ${refused}`, refused));
}

const nameOf = (entry: Entry): string => entry.batch ?? entry.ticket.key;

/**
 * Record on every ticket of a run where its wait for the provider stands.
 * @param context the pool's context
 * @param entry the run's entry on the queue
 * @param providerWait the wait to record; undefined forgets it
 */
function record(context: PoolContext, entry: Entry, providerWait: Entry["providerWait"]): void {
  updateEach(context, runMembers(context, entry), (queue: Queue, key: string) => replace(queue, key, (member) => ({ ...member, providerWait })));
}
