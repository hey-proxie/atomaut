/**
 * module: one look at a run that may hold a job no runner took (HEY-394): it is judged (`judge.ts`), recorded, and rerun when a try is due, with `rerun_checks`' own rerun.
 *
 * NO TIMER OF ITS OWN. It is called from the reads the board already makes: the feedback watch, the followed look and the board-signals pass.
 */
import type { CiJob, CiRun } from "../../plugins/contracts/code-host.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.types.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { isFollowedPull } from "../followed-pulls/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { rerunFailed } from "../pull-routes/rerun-failed.ts";
import { judge, type Judgement, MAX_TRIES, waitAfter } from "./judge.ts";
import { keepUnacquired, loadUnacquired, recordKey, type UnacquiredRecord, type UnacquiredRecords } from "./store.ts";
import { waitSentence } from "./words.ts";

export type LookContext = Pick<PoolContext, "codeHost" | "now"> & Readonly<{ settings: Pick<PoolContext["settings"], "stateDir"> }>;

/** The run looked at: where it is, and the pull request it is of, null for a scheduled run. */
export type RunAsk = Readonly<{ repository: string; runId: number; pull: string | null; workflow?: string }>;

/** What the caller hides: the names of the jobs no worker is told of, and whether the run is the board's to mend (`isHeld`). */
export type Looked = Readonly<{ hidden: readonly string[]; isHeld: boolean }>;

const NOTHING: Looked = { hidden: [], isHeld: false };

/** The completed runs already found not to be held, by board and then by the key a caller gives: an ended job never changes, so it is not read again. */
const SETTLED = new WeakMap<CodeHost, Map<string, Looked>>();

const settledOf = (codeHost: CodeHost): Map<string, Looked> => {
  const settled = SETTLED.get(codeHost) ?? new Map<string, Looked>();
  SETTLED.set(codeHost, settled);
  return settled;
};

/** A look at one run: where it is, its key among the records, what is kept of it, and the caller's sight of it. */
type Looking = Readonly<{ ask: RunAsk; key: string; record: UnacquiredRecord | undefined; sight: string | undefined }>;

/**
 * Look at the run of `ask` on `ctx`. `seen`, when given, names what the caller saw of an ended run, and the same sight of a run found not to be held is answered without a read.
 * @param ctx the board
 * @param ask the run
 * @param seen what the caller saw of it
 */
export async function lookAtRun(ctx: LookContext, ask: RunAsk, seen?: string): Promise<Looked> {
  const records = recordsOf(ctx);
  if (records === null) return NOTHING;
  const key = recordKey(ask.repository, ask.runId);
  const looking: Looking = { ask, key, record: records[key], sight: seen === undefined ? undefined : `${key} ${seen}` };
  return settledBefore(ctx, looking) ?? readAndLook(ctx, looking);
}

/**
 * The records in `ctx`'s state directory, or null when they cannot be read, which is said: nothing is then rerun, and every red is told as it is.
 * @param ctx the board
 */
export function recordsOf(ctx: LookContext): UnacquiredRecords | null {
  try {
    return loadUnacquired(ctx.settings.stateDir);
  } catch (err) {
    log(`unacquired jobs: the record cannot be read, so nothing is rerun: ${messageOf(err).split("\n")[0]}`);
    return null;
  }
}

/** The answer kept on `ctx` for the `sight` of a run with no `record`, or undefined when the run must be read. */
const settledBefore = (ctx: LookContext, { record, sight }: Looking): Looked | undefined => (record === undefined && sight !== undefined ? settledOf(ctx.codeHost).get(sight) : undefined);

/** Read the run of `looking` through `ctx`'s code host and act on it. One that cannot be read stays as it was kept. */
async function readAndLook(ctx: LookContext, looking: Looking): Promise<Looked> {
  const { ask, record } = looking;
  const run = await ctx.codeHost.readCiRun?.(ask.repository, ask.runId).catch(() => null) ?? null;
  if (run === null) return record === undefined ? NOTHING : { hidden: record.hidden, isHeld: true };
  const judged = judge(run, ctx.now(), record);
  if (judged.kind === "held") await hold(ctx, looking, { run, judged });
  if (judged.kind === "held" || judged.kind === "unsaid") return { hidden: judged.hidden, isHeld: judged.kind === "held" || judged.hidden.length > 0 };
  return letGo(ctx, looking, { run, hidden: judged.kind === "none" ? [] : judged.hidden });
}

/** Forget the run under `key` on `ctx`, which is not held, and keep for its `sight` the answer for an ended `run`, whose jobs `hidden` no worker is told of. */
function letGo(ctx: LookContext, { key, sight }: Looking, { run, hidden }: Readonly<{ run: CiRun; hidden: readonly string[] }>): Looked {
  forget(ctx, key);
  const looked = { hidden, isHeld: false };
  if (sight !== undefined && run.status === "completed") settledOf(ctx.codeHost).set(sight, looked);
  return looked;
}

type Held = Readonly<{ run: CiRun; judged: Extract<Judgement, { kind: "held" }> }>;

/** Keep the record of the run of `looking` on `ctx` as `held` says it now stands, and make the rerun it is due. Another look that wrote it while this one read the run has the later word. */
async function hold(ctx: LookContext, looking: Looking, held: Held): Promise<void> {
  const { key, record } = looking;
  if (JSON.stringify(loadUnacquired(ctx.settings.stateDir)[key]) !== JSON.stringify(record)) return;
  const next = recordFor(looking, held);
  keep(ctx, key, next);
  const addresses = held.judged.unacquired.flatMap(({ detailsUrl }) => detailsUrl ?? []);
  if (held.judged.due && addresses.length > 0) await rerun(ctx, key, { run: held.run, record: next, addresses });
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

type Rerunning = Readonly<{ run: CiRun; record: UnacquiredRecord; addresses: readonly string[] }>;

/** Rerun the `run` of `record` under `key` on `ctx`, at its `addresses`: the try is written before the host is asked, so a board that stops in between loses a try and never makes one too many. */
async function rerun(ctx: LookContext, key: string, { run, record, addresses }: Rerunning): Promise<void> {
  const asked = askedOf(ctx.now(), run, record);
  const claim = (): boolean => claimTry(ctx, key, asked);
  const made = await rerunFailed(ctx.codeHost, { head: record.head, addresses }, claim);
  if (made.kind === "refused") refuse(ctx, key, { asked, why: made.why });
  if (made.kind === "rerun") answered(ctx, key, asked);
}

/** `record` as it stands once the next rerun of `run` is asked at `at`, not yet answered. */
function askedOf(at: number, run: CiRun, record: UnacquiredRecord): UnacquiredRecord {
  const tries = record.tries + 1;
  return { ...withoutKeys(record, "refused"), tries, attempt: run.attempt ?? 1, askedAt: at, answered: false, view: { state: "running", try: tries, at } };
}

/** Write the try of `asked` under `key` on `ctx`, unless another look made one meanwhile. */
function claimTry(ctx: LookContext, key: string, asked: UnacquiredRecord): boolean {
  if (loadUnacquired(ctx.settings.stateDir)[key]?.tries !== asked.tries - 1) return false;
  keep(ctx, key, asked);
  return true;
}

/** Keep that the host took the rerun of `asked`, under `key` on `ctx`, and say it. */
function answered(ctx: LookContext, key: string, asked: UnacquiredRecord): void {
  keep(ctx, key, { ...asked, answered: true });
  log(`unacquired jobs: ${key}: rerun ${asked.tries} of ${MAX_TRIES} asked for ${asked.jobs.join(", ")}`);
}

/** Keep a refused rerun of `asked` under `key` on `ctx`, with `why`: it has used its try, and the next wait runs from now. */
function refuse(ctx: LookContext, key: string, { asked, why }: Readonly<{ asked: UnacquiredRecord; why: string }>): void {
  const at = ctx.now();
  const view = asked.tries >= MAX_TRIES ? { state: "spent" as const, try: asked.tries, at } : { state: "waiting" as const, try: asked.tries + 1, at: at + waitAfter(asked.tries) };
  keep(ctx, key, { ...withoutKeys(asked, "attempt", "askedAt", "answered"), refused: { why, at }, view });
  log(`unacquired jobs: ${key}: rerun ${asked.tries} of ${MAX_TRIES} was refused: ${why}`);
}

/** Keep `record` under `key` on `ctx` and bring the needs-you items up to date. */
function keep(ctx: LookContext, key: string, record: UnacquiredRecord | undefined): void {
  keepUnacquired(ctx.settings.stateDir, key, record);
  writeUnacquiredSignals(ctx.settings.stateDir);
}

/**
 * Keep nothing more of the run under `key` on `ctx`.
 * @param ctx the board
 * @param key the run's key among the records
 */
export const forget = (ctx: LookContext, key: string): void => keep(ctx, key, undefined);

/**
 * One needs-you item for each run of `stateDir` out of tries, but a followed pull request's, which its own item says. Written only when the items changed.
 * @param stateDir the board's state directory
 */
export function writeUnacquiredSignals(stateDir: string): void {
  const signals = Object.values(loadUnacquired(stateDir)).flatMap((record) => signalOf(stateDir, record));
  const last = loadSignals(stateDir).filter(({ target }) => target?.startsWith(TARGET) === true);
  if (JSON.stringify(signals) !== JSON.stringify(last)) setSignals(stateDir, "unacquired-jobs", signals);
}

const TARGET = "unacquired:";

/** The item of `record`, as a list of one, or none; `stateDir` says whether its pull request is followed. */
function signalOf(stateDir: string, record: UnacquiredRecord): BoardSignal[] {
  const { view, pull, repository, runId } = record;
  const isSaidElsewhere = pull !== null && isFollowedPull(stateDir, pull);
  if (view?.state !== "spent" || isSaidElsewhere) return [];
  const reason = `${pull === null ? `${repository} ${record.workflow}` : pullLabel(pull)}: ${waitSentence(record)}`;
  return [{ kind: "needs-you", key: null, reason, since: view.at, act: actOf(record), target: `${TARGET}${recordKey(repository, runId)}` }];
}

/** What a person does about the run of `repository` and `runId`, which is of `pull` or of none. */
const actOf = ({ pull, repository, runId }: UnacquiredRecord): string =>
  (pull === null ? `"Re-run failed jobs" on https://github.com/${repository}/actions/runs/${runId}` : `rerun_checks(pull: "${pull}")`);
