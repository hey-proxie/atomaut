/**
 * module: one look at a run that may hold a job no runner took (HEY-394): it is judged (`judge.ts`), recorded, and rerun when a try is due, with `rerun_checks`' own rerun.
 *
 * NO TIMER OF ITS OWN. It is called from the reads the board already makes: the feedback watch, the followed look and the board-signals pass.
 */
import type { CiJob, CiRun } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { isFollowedPull } from "../followed-pulls/store.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { rerunFailed } from "../pull-routes/rerun-failed.ts";
import { judge, MAX_TRIES, waitAfter } from "./judge.ts";
import { keepUnacquired, loadUnacquired, recordKey } from "./store.ts";
import { waitSentence } from "./words.ts";
import type { EndedRunHidden, Held, Looked, Looking, LookContext, Rerunning, RefusedRerun, RunAsk } from "./look.types.ts";
import type { UnacquiredRecord, UnacquiredRecords } from "./store.types.ts";

const NOTHING: Looked = { hidden: [], isHeld: false };

/** The completed runs already found not to be held, by board and then by the key a caller gives: an ended job never changes, so it is not read again. */
const SETTLED = new WeakMap<CodeHost, Map<string, Looked>>();

const settledOf = (codeHost: CodeHost): Map<string, Looked> => {
  const settled = SETTLED.get(codeHost) ?? new Map<string, Looked>();
  SETTLED.set(codeHost, settled);
  return settled;
};

/**
 * Look at the run of `ask` on `context`. `seen`, when given, names what the caller saw of an ended run, and the same sight of a run found not to be held is answered without a read.
 * @param context the board
 * @param ask the run
 * @param seen what the caller saw of it
 */
export async function lookAtRun(context: LookContext, ask: RunAsk, seen?: string): Promise<Looked> {
  const records = recordsOf(context);
  if (records === null) return NOTHING;
  const key = recordKey(ask.repository, ask.runId);
  const looking: Looking = { ask, key, record: records[key], sight: seen === undefined ? undefined : `${key} ${seen}` };
  return settledBefore(context, looking) ?? readAndLook(context, looking);
}

/**
 * The records in `context`'s state directory, or null when they cannot be read, which is said: nothing is then rerun, and every red is told as it is.
 * @param context the board
 */
export function recordsOf(context: LookContext): UnacquiredRecords | null {
  try {
    return loadUnacquired(context.settings.stateDir);
  } catch (error) {
    log(`unacquired jobs: the record cannot be read, so nothing is rerun: ${messageOf(error).split("\n", 1)[0]}`);
    return null;
  }
}

/**
 * The answer kept on `context` for the `sight` of a run with no `record`, or undefined when the run must be read.
 * @param context the board
 * @param looking the look at the run
 * @param looking.record what is kept of the run, if anything
 * @param looking.sight what the caller saw of the run, if anything
 */
const settledBefore = (context: LookContext, { record, sight }: Looking): Looked | undefined => (record === undefined && sight !== undefined ? settledOf(context.codeHost).get(sight) : undefined);

/** Read the run of `looking` through `context`'s code host and act on it. One that cannot be read stays as it was kept. */
async function readAndLook(context: LookContext, looking: Looking): Promise<Looked> {
  const { ask, record } = looking;
  const run = await readRunOf(context, ask);
  if (run === null) return record === undefined ? NOTHING : { hidden: record.hidden, isHeld: true };
  const judged = judge(run, context.now(), record);
  if (judged.kind === "held") await hold(context, looking, { run, judged });
  if (judged.kind === "held" || judged.kind === "unsaid") return { hidden: judged.hidden, isHeld: judged.kind === "held" || judged.hidden.length > 0 };
  return letGo(context, looking, { run, hidden: judged.kind === "none" ? [] : judged.hidden });
}

/**
 * The run `ask` names as the code host reads it, or null when it cannot be read.
 * @param context the board
 * @param ask the run
 */
async function readRunOf(context: LookContext, ask: RunAsk): Promise<CiRun | null> {
  const pending = context.codeHost.readCiRun?.(ask.repository, ask.runId);
  try {
    return (await pending) ?? null;
  } catch {
    return null;
  }
}

/** Forget the run under `key` on `context`, which is not held, and keep for its `sight` the answer for an ended `run`, whose jobs `hidden` no worker is told of. */
function letGo(context: LookContext, { key, sight }: Looking, { run, hidden }: EndedRunHidden): Looked {
  forget(context, key);
  const looked = { hidden, isHeld: false };
  if (sight !== undefined && run.status === "completed") settledOf(context.codeHost).set(sight, looked);
  return looked;
}

/** Keep the record of the run of `looking` on `context` as `held` says it now stands, and make the rerun it is due. Another look that wrote it while this one read the run has the later word. */
async function hold(context: LookContext, looking: Looking, held: Held): Promise<void> {
  const { key, record } = looking;
  if (JSON.stringify(loadUnacquired(context.settings.stateDir)[key]) !== JSON.stringify(record)) return;
  const next = recordFor(looking, held);
  keep(context, key, next);
  const addresses = held.judged.unacquired.flatMap(({ detailsUrl = [] }) => detailsUrl);
  if (held.judged.due && addresses.length > 0) await rerun(context, key, { run: held.run, record: next, addresses });
}

/** The record of a held run: what was kept of it (`record`), with what `ask` and the `run` as `judged` say now. */
function recordFor({ ask, record }: Looking, { run, judged }: Held): UnacquiredRecord {
  return {
    jobs: [], mac: false, tries: 0, ...record, ...jobsOf(judged.unacquired), repository: ask.repository, runId: ask.runId, pull: ask.pull, workflow: ask.workflow ?? record?.workflow ?? run.name,
    head: run.headSha!, hidden: judged.hidden, view: judged.view,
  };
}

/** The names of the `unacquired` jobs and whether they asked for a Mac; nothing while an attempt shows none, which keeps what is known. */
function jobsOf(unacquired: readonly CiJob[]): Partial<Pick<UnacquiredRecord, "jobs" | "mac">> {
  if (unacquired.length === 0) return {};
  return { jobs: unacquired.map(({ name }) => name), mac: unacquired.some(({ labels }) => labels?.some((label) => /mac/i.test(label))) };
}

/** Rerun the `run` of `record` under `key` on `context`, at its `addresses`: the try is written before the host is asked, so a board that stops in between loses a try and never makes one too many. */
async function rerun(context: LookContext, key: string, { run, record, addresses }: Rerunning): Promise<void> {
  const asked = askedOf(context.now(), run, record);
  const canClaim = (): boolean => canClaimTry(context, key, asked);
  const made = await rerunFailed(context.codeHost, { head: record.head, addresses }, canClaim);
  if (made.kind === "refused") refuse(context, key, { asked, why: made.why });
  else if (made.kind === "rerun") answered(context, key, asked);
}

/** `record` as it stands once the next rerun of `run` is asked at `at`, not yet answered. */
function askedOf(at: number, run: CiRun, record: UnacquiredRecord): UnacquiredRecord {
  const tries = record.tries + 1;
  return { ...withoutKeys(record, "refused"), tries, attempt: run.attempt ?? 1, askedAt: at, answered: false, view: { state: "running", try: tries, at } };
}

/** Write the try of `asked` under `key` on `context`, unless another look made one meanwhile. */
function canClaimTry(context: LookContext, key: string, asked: UnacquiredRecord): boolean {
  if (loadUnacquired(context.settings.stateDir)[key]?.tries !== asked.tries - 1) return false;
  keep(context, key, asked);
  return true;
}

/** Keep that the host took the rerun of `asked`, under `key` on `context`, and say it. */
function answered(context: LookContext, key: string, asked: UnacquiredRecord): void {
  keep(context, key, { ...asked, answered: true });
  log(`unacquired jobs: ${key}: rerun ${asked.tries} of ${MAX_TRIES} asked for ${asked.jobs.join(", ")}`);
}

/** Keep a refused rerun of `asked` under `key` on `context`, with `why`: it has used its try, and the next wait runs from now. */
function refuse(context: LookContext, key: string, { asked, why }: RefusedRerun): void {
  const at = context.now();
  const view = asked.tries >= MAX_TRIES ? { state: "spent" as const, try: asked.tries, at } : { state: "waiting" as const, try: asked.tries + 1, at: at + waitAfter(asked.tries) };
  keep(context, key, { ...withoutKeys(asked, "attempt", "askedAt", "answered"), refused: { why, at }, view });
  log(`unacquired jobs: ${key}: rerun ${asked.tries} of ${MAX_TRIES} was refused: ${why}`);
}

/** Keep `record` under `key` on `context` and bring the needs-you items up to date. */
function keep(context: LookContext, key: string, record: UnacquiredRecord | undefined): void {
  keepUnacquired(context.settings.stateDir, key, record);
  writeUnacquiredSignals(context.settings.stateDir);
}

/**
 * Keep nothing more of the run under `key` on `context`.
 * @param context the board
 * @param key the run's key among the records
 */
export const forget = (context: LookContext, key: string): void => keep(context, key, undefined);

/**
 * One needs-you item for each run of `stateDirectory` out of tries, but a followed pull request's, which its own item says. Written only when the items changed.
 * @param stateDirectory the board's state directory
 */
export function writeUnacquiredSignals(stateDirectory: string): void {
  const signals = Object.values(loadUnacquired(stateDirectory)).flatMap((record) => signalOf(stateDirectory, record));
  const last = loadSignals(stateDirectory).filter(({ target }) => target?.startsWith(TARGET) === true);
  if (JSON.stringify(signals) !== JSON.stringify(last)) setSignals(stateDirectory, "unacquired-jobs", signals);
}

const TARGET = "unacquired:";

/** The item of `record`, as a list of one, or none; `stateDirectory` says whether its pull request is followed. */
function signalOf(stateDirectory: string, record: UnacquiredRecord): BoardSignal[] {
  const { view, pull, repository, runId } = record;
  const isSaidElsewhere = pull !== null && isFollowedPull(stateDirectory, pull);
  if (isSaidElsewhere || view?.state !== "spent") return [];
  const reason = `${pull === null ? `${repository} ${record.workflow}` : pullLabel(pull)}: ${waitSentence(record)}`;
  return [{ kind: "needs-you", key: null, reason, since: view.at, act: actOf(record), target: `${TARGET}${recordKey(repository, runId)}` }];
}

/** What a person does about the run of `repository` and `runId`, which is of `pull` or of none. */
const actOf = ({ pull, repository, runId }: UnacquiredRecord): string =>
  (pull === null ? `"Re-run failed jobs" on https://github.com/${repository}/actions/runs/${runId}` : `rerun_checks(pull: "${pull}")`);
