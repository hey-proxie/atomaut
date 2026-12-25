// @ts-check
import { dirname } from "node:path";
import { hostHerdrPlace, type HerdrPlace } from "./herdr-place.ts";
import { defaultServiceDependencies, herdrSessionOfHost, ServiceRefusal, startService, unitFor, type Started, type ServiceDeps, type Unit } from "../service.ts";
import { readLiveRuns } from "../instance-queue.ts";
import { MS_PER_SECOND, TimeLimitError, withinTime } from "../time-limit.ts";

export type MoveDependencies = Readonly<{
  services: ServiceDeps;
  /** The runs the instance has live, or null when its queue cannot be read. */
  liveRuns: () => number | null;
  /** Where the server of `session` runs now. */
  placeOf: (session: string) => HerdrPlace;
  wait: (ms: number) => Promise<void>;
  /** How long the unit's start may take, in ms. Default 60 s; a test passes a short one. */
  limitMs?: number;
  /** Starts the herdr unit. Default `startService("herdr", services)`; the transcript passes one that never settles, to show the move's time-out (HEY-20). */
  start?: (services: ServiceDeps) => Promise<Started>;
}>;

const STOP_TRIES = 20;
const STOP_WAIT_MS = 500;
/** How long the unit's start may take before the move says it did not finish (A11-225). */
const DEFAULT_LIMIT_MS = 60_000;
const MOVE_STEPS = 4;
const STEP = { register: 1, stop: 2, start: 3, answer: 4 } as const;

type Report = (stepNumber: number, text: string) => void;

const running = (live: number | null): string => (live === null ? "the queue cannot be read, so how many runs are live is not known" : `${live} ${live === 1 ? "run is" : "runs are"} live`);

/**
 * Start herdr's service. REFUSES, naming the live runs, while a server runs outside the unit and `move` is not given. With `move` it runs four steps, each said through `say` as it finishes
 * (so a failure or a hang leaves the earlier steps on screen): the unit is registered, the server outside it is stopped, the unit is started, and the server is seen answering in it. Then a result
 * line ends it. A step that fails refuses with its number, what it was doing and the fix. Every wait is bounded.
 * Moving a server that runs outside the unit ends every pane and agent in it; herdr restores the workspaces and resumes each worker with `claude --resume`, but a worker mid-tool-call loses that call. So the move happens only when `move` is given, on purpose, at a quiet moment.
 * @param options how the start runs
 * @param options.move whether to move a server that runs outside the unit into the unit now
 * @param deps the services, live-run count, server places, waits and time limit the start uses
 * @param say receives each step's line as it finishes; does nothing by default
 */
export async function startHerdr({ move }: { move: boolean }, deps: MoveDependencies, say: (line: string) => void = () => undefined): Promise<Started> {
  const session = herdrSessionOfHost(deps.services);
  const limitMs = deps.limitMs ?? DEFAULT_LIMIT_MS;
  const place = deps.placeOf(session);
  const outside = place.kind === "instance" || place.kind === "elsewhere";
  refuseUnmoved({ move, session, place, outside, deps });
  if (!move) return bounded(limitMs, "starting the herdr unit", startUnit(deps));
  return moveHerdr({ session, place, outside }, deps, say);
}

function refuseUnmoved({ move, session, place, outside, deps }: { move: boolean; session: string; place: HerdrPlace; outside: boolean; deps: MoveDependencies }): void {
  if (place.kind === "unknown" && !move) {
    throw new ServiceRefusal(`where the herdr server for session ${session} runs cannot be read (${place.why}), so it is not started. Run \`atomaut start herdr --move\` to stop whatever runs and start the unit`);
  }
  if (outside && !move) {
    throw new ServiceRefusal(`the herdr server for session ${session} runs outside atomaut-herdr.service (${whereOf(place)}), and moving it ends every pane and agent in it: ${running(deps.liveRuns())}. `
      + "Run `atomaut start herdr --move` at a quiet moment");
  }
}

const startUnit = (deps: MoveDependencies): Promise<Started> => (deps.start ?? ((services) => startService("herdr", services)))(deps.services);

function whereOf(place: HerdrPlace): string {
  return place.kind === "instance" || place.kind === "elsewhere" || place.kind === "unit" ? place.where : place.kind;
}

/**
 * The move: the four steps and the result line, said through `say` as each finishes.
 * The unit is registered before anything is stopped: an instance that finds no server in between starts the unit, and never spawns one beside it.
 * @param options the server to move
 * @param options.session the herdr session the server belongs to
 * @param options.place where the server runs, as read before the move
 * @param options.outside whether the server runs outside the unit
 * @param deps the services, live-run count, server places, waits and time limit the move uses
 * @param say receives each step's line as it finishes
 */
async function moveHerdr({ session, place, outside }: { session: string; place: HerdrPlace; outside: boolean }, deps: MoveDependencies, say: (line: string) => void): Promise<Started> {
  const unit = unitFor("herdr", deps.services);
  const logHint = unit.log ?? `\`journalctl --user -u ${unit.id}\``;
  const report = (n: number, text: string): void => say(`step ${n} of ${MOVE_STEPS}: ${text}`);
  await step({ stepNumber: STEP.register, doing: "registering the unit", fix: `Make ${dirname(unit.path)} writable, then run \`atomaut start herdr --move\` again`, body: () => registerUnit({ services: deps.services, unit, report }) });
  const stopByHand = `Run \`herdr --session ${session} server stop\` by hand, then \`atomaut start herdr --move\` again`;
  await step({ stepNumber: STEP.stop, doing: "stopping the outside server", fix: stopByHand, body: () => stopOutsideServer({ session, place, outside, deps, report }) });
  const started = await step({ stepNumber: STEP.start, doing: "starting the unit", fix: `Run \`atomaut status herdr\` and read ${logHint}`, body: () => startInUnit({ deps, logHint, report }) });
  await step({ stepNumber: STEP.answer, doing: "waiting for the server in the unit", fix: `Read ${logHint}, then run \`atomaut start herdr\``, body: () => answerInUnit({ session, deps, report }) });
  say(`moved herdr into its service: the server for session ${session} runs in ${started.id}, and herdr restores its workspaces in it`);
  return started;
}

function registerUnit({ services, unit, report }: { services: ServiceDeps; unit: Unit; report: Report }): void {
  const registered = services.exists(unit.path);
  if (!registered) services.write(unit.path, unit.text);
  report(STEP.register, `registered the herdr unit (${unit.manager} ${unit.id}, ${registered ? `already registered at ${unit.path}` : unit.path})`);
}

async function stopOutsideServer({ session, place, outside, deps, report }: { session: string; place: HerdrPlace; outside: boolean; deps: MoveDependencies; report: Report }): Promise<void> {
  if (!(outside || place.kind === "unknown")) {
    report(STEP.stop, "no herdr server ran outside the unit, so none was stopped");
    return;
  }
  const stopped = deps.services.run("herdr", ["--session", session, "server", "stop"]);
  if (stopped.status !== 0) throw new ServiceRefusal(`herdr would not stop its server for session ${session}: ${(stopped.stderr || stopped.stdout).trim() || `exit ${stopped.status}`}. Nothing was started`);
  await goneOrRefuse(session, deps);
  report(STEP.stop, `stopped the herdr server that ran outside the unit (${whereOf(place)}); herdr restores its workspaces when the unit's server is up`);
}

async function startInUnit({ deps, logHint, report }: { deps: MoveDependencies; logHint: string; report: Report }): Promise<Started> {
  const result = await bounded(deps.limitMs ?? DEFAULT_LIMIT_MS, "starting the herdr unit", startUnit(deps));
  report(STEP.start, `started the herdr unit (${result.manager} ${result.id}), logging to ${logHint}`);
  return result;
}

async function answerInUnit({ session, deps, report }: { session: string; deps: MoveDependencies; report: Report }): Promise<void> {
  report(STEP.answer, `the herdr server for session ${session} answers in the unit (${await answeringInUnit(session, deps)})`);
}

/**
 * `withinTime`, with the time-out refused as a `ServiceRefusal` like every other refusal here, so a caller that prints refusals and carries on (onboard) does so for it too.
 * @param ms the longest the work may take, in ms
 * @param what the step's name, for the time-out message
 * @param promise the work being bounded
 */
async function bounded<T>(ms: number, what: string, promise: Promise<T>): Promise<T> {
  try {
    return await withinTime(ms, what, promise);
  } catch (err) {
    throw err instanceof TimeLimitError ? new ServiceRefusal(err.message) : err;
  }
}

/**
 * Run one step of the move. A failure is refused as `step <n> of 4 (<doing>) failed: <why>. <fix>`: the person is told which step ended it, and what to do.
 * @param options the step and its work
 * @param options.stepNumber which of the move's four steps this is
 * @param options.doing what the step is doing, in words, for the refusal
 * @param options.fix what the person does next when the step fails
 * @param options.body the step's work; a throw becomes the refusal
 */
async function step<T>({ stepNumber, doing, fix, body }: { stepNumber: number; doing: string; fix: string; body: () => T | Promise<T> }): Promise<T> {
  try {
    return await body();
  } catch (err) {
    throw new ServiceRefusal(`step ${stepNumber} of ${MOVE_STEPS} (${doing}) failed: ${(err as Error).message.replace(/\.+$/, "")}. ${fix}`);
  }
}

async function goneOrRefuse(session: string, deps: MoveDependencies): Promise<void> {
  for (let attempt = 0; attempt < STOP_TRIES; attempt += 1) {
    if (deps.placeOf(session).kind === "none") return;
    await deps.wait(STOP_WAIT_MS);
  }
  throw new ServiceRefusal(`the herdr server for session ${session} still runs after \`server stop\`. Nothing was started`);
}

/** Where the server runs once it reads as in the unit. atomaut has no call that asks herdr itself, so "answering" is the place check naming the unit's own process group or cgroup.
 * @param session the herdr session to look for
 * @param deps the wiring that reads where the server runs
 */
async function answeringInUnit(session: string, deps: MoveDependencies): Promise<string> {
  for (let attempt = 0; attempt < STOP_TRIES; attempt += 1) {
    const where = await unitPlaceOrWait(session, deps);
    if (where !== null) return where;
  }
  throw new ServiceRefusal(`the herdr server for session ${session} is not running in the unit ${STOP_TRIES * STOP_WAIT_MS / MS_PER_SECOND}s after it started`);
}

/** Where the server of `session` runs when `deps` reads it as in the unit now; else null, after the wait before the next look. */
async function unitPlaceOrWait(session: string, deps: MoveDependencies): Promise<string | null> {
  const place = deps.placeOf(session);
  if (place.kind === "unit") return place.where;
  await deps.wait(STOP_WAIT_MS);
  return null;
}

/**
 * The wiring of this machine: its services, its queue and its processes.
 * @param services this machine's services, by default `defaultServiceDependencies()`
 */
export function defaultMoveDeps(services: ServiceDeps = defaultServiceDependencies()): MoveDependencies {
  return {
    services, liveRuns: () => readLiveRuns(), placeOf: (session) => hostHerdrPlace(services, session),
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  };
}
