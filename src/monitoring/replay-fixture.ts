/**
 * Made-up journal lines for the replay of the alert rules (HEY-289), in the shape Vector sends them. No real line is in it.
 *
 * `ticketDay` is the 24 hours the ticket counted: its table's rows and counts, moved to end at `now`. The `agents` rows have only the ticket's counts as their source; the successes of
 * `trace-ingest` and `trace-publish` and the units that failed a few times are the plan's count of `ai-server`'s journal. `drill` is a host with more than 7 days of history, for the three
 * rules that stay silent without one.
 * @module
 */

export interface Line {
  timestamp: string;
  message: string;
  host: string;
  unit: string;
  event: "log" | "failed" | "started" | "restart";
  level: "info" | "error";
}

interface Unit {
  host: string;
  unit: string;
}

/** `count` times spread evenly over the `span` milliseconds that end `before` milliseconds before `now`. */
interface Spread {
  now: number;
  count: number;
  span: number;
  before?: number;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export function ticketDay(now: number): Line[] {
  const rows = [
    refusedComments(now),
    crashLoop({ now, host: "agents", unit: "atomaut-terminal.service" }, 7810, "cannot listen: the port is in use"),
    crashLoop({ now, host: "agents", unit: "a11ign-event-tunnel.service" }, 2828, "the tunnel failed to start"),
    crashLoop({ now, host: "ai-server", unit: "atomaut-chairman-listen.service" }, 1219, "the transcriber did not answer: connection refused"),
    ...failingOneShots(now),
  ];
  return [...rows, ...nowAndThen(now), autoUpdates(now), recovered(now)].flat();
}

/** One error, on many tickets and comments, over the day before `now`. */
function refusedComments(now: number): Line[] {
  const unit = { host: "agents", unit: "atomaut-instance.service" };
  return spread({ now, count: 6493, span: DAY_MS }).map((at, index) => logged(at, unit, `ticket:serve: the comment on HEY-${index % 40} (${madeUpId(index % 90)}) failed: Entity not found`));
}

function spread({ now, count, span, before = 0 }: Spread): number[] {
  return Array.from({ length: count }, (_, index) => now - before - Math.floor(((index + 0.5) * span) / count));
}

function logged(at: number, where: Unit, message: string): Line {
  const level = /failed|not found|in use|refused/i.test(message) ? "error" : "info";
  return { timestamp: new Date(at).toISOString(), message, ...where, event: "log", level };
}

function madeUpId(index: number): string {
  return `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

/** A service that keeps crashing over the day before `now`, at `where`: systemd writes `Started` for it each time, which is not a success, and it says `why` before each of its `failures`. */
function crashLoop({ now, ...where }: Unit & { now: number }, failures: number, why: string): Line[] {
  return spread({ now, count: failures, span: DAY_MS }).flatMap((at) => [started(at - 2, where), logged(at - 1, where, why), failed(at, where)]);
}

function started(at: number, where: Unit): Line {
  return { ...logged(at, where, `Started ${where.unit} - a made-up unit.`), event: "started" };
}

export function failed(at: number, where: Unit): Line {
  return { ...logged(at, where, `${where.unit}: Failed with result 'exit-code'.`), event: "failed", level: "error" };
}

/** The table's last row: three one-shots on `ai-server` over the day before `now`, two of which also succeeded now and then. */
function failingOneShots(now: number): Line[][] {
  return [
    oneShot(now, "atomaut-chairman-watch.service", { failures: 288 }),
    oneShot(now, "atomaut-trace-ingest.service", { failures: 282, successes: 5 }),
    oneShot(now, "atomaut-trace-publish.service", { failures: 141, successes: 2 }),
  ];
}

/** `unit` failing `failures` times in the day before `now`. Its `successes` end 2 hours before, because one in the last hour would rightly end its alert. */
function oneShot(now: number, unit: string, { failures, successes = 0 }: { failures: number; successes?: number }): Line[] {
  const where = { host: "ai-server", unit };
  const failedRuns = spread({ now, count: failures, span: DAY_MS }).map((at) => failed(at, where));
  return [...failedRuns, ...spread({ now, count: successes, span: 20 * HOUR_MS, before: 2 * HOUR_MS }).map((at) => finished(at, where))];
}

export function finished(at: number, where: Unit): Line {
  return { ...logged(at, where, `Finished ${where.unit} - a made-up unit.`), event: "started" };
}

/** Units that failed a few times in the day before `now`: too few for the rules of `rules.yaml`, and those that failed twice or more and were not started again stay failed. */
function nowAndThen(now: number): Line[][] {
  const failuresOf = { instance: 5, ui: 4, "board-report": 1, "manager-spend-post": 1, "tmp-prune": 1 };
  return Object.entries(failuresOf).map(([name, failures]) => oneShot(now, `atomaut-${name}.service`, { failures }));
}

function autoUpdates(now: number): Line[] {
  return ["agents", "ai-server"].flatMap((host) => spread({ now, count: 144, span: DAY_MS }).map((at) => finished(at, { host, unit: "atomaut-auto-update.service" })));
}

/** A service that failed once, 3 hours before `now`, and has been up since: it is not failing now. */
function recovered(now: number): Line[] {
  const where = { host: "ai-server", unit: "atomaut-recovered.service" };
  return [failed(now - 3 * HOUR_MS, where), started(now - 2 * HOUR_MS, where)];
}

/** Nine days of the drill host, ending at `now`. */
export function drill(now: number): Line[] {
  const history = 9 * DAY_MS;
  const heartbeat = spread({ now, count: 9 * 24, span: history }).map((at) => logged(at, { host: "drill", unit: "drill-heartbeat.service" }, "alive"));
  return [...heartbeat, ...newAndRepeating(now), ...stillNew(now), ...spiking(now, history), ...steady(now, history), ...coded(now), ...stoppedSucceeding(now)];
}

/** Six in the last half hour before `now` and none earlier: new, repeating, and too few for "keeps failing". */
function newAndRepeating(now: number): Line[] {
  return drillErrors("the new call", { now, count: 6, span: HOUR_MS / 2 });
}

/** Six an hour for the 3 hours before `now`: still new in its third hour, and too few for "keeps failing". */
function stillNew(now: number): Line[] {
  return drillErrors("the ongoing call", { now, count: 18, span: 3 * HOUR_MS });
}

/** A few a day over the `history` before `now`, then 60 in half an hour: far above its usual rate. */
function spiking(now: number, history: number): Line[] {
  return [...drillErrors("the spiking call", { now, count: 16, span: history - DAY_MS, before: DAY_MS }), ...drillErrors("the spiking call", { now, count: 60, span: HOUR_MS / 2 })];
}

/** Sixty an hour over the whole `history` before `now`: frequent, neither new nor above its usual rate. */
function steady(now: number, history: number): Line[] {
  return drillErrors("the steady call", { now, count: 9 * 24 * 60, span: history });
}

/** Eight an hour for the 3 hours before `now`, each with words of its own and one error code: one kind, not twenty-four. */
function coded(now: number): Line[] {
  return spread({ now, count: 24, span: 3 * HOUR_MS }).map((at, index) => logged(at, { host: "drill", unit: "drill-instance.service" }, `ticket:serve: HEY-${index} could not be moved: ${madeUpId(index)} failed error=tracker-write-failed ticket=HEY-${index}`));
}

/** A unit that should have run: its last success is 5 hours before `now`. */
function stoppedSucceeding(now: number): Line[] {
  return spread({ now, count: 20, span: DAY_MS, before: 5 * HOUR_MS }).map((at) => finished(at, { host: "drill", unit: "drill-auto-update.service" }));
}

/** Error lines of the drill host's board that say `what` failed, at the times `times` asks for. */
function drillErrors(what: string, times: Spread): Line[] {
  return spread(times).map((at) => logged(at, { host: "drill", unit: "drill-instance.service" }, `ticket:serve: ${what} failed`));
}
