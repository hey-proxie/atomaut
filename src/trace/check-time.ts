import { existsSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { nearestRank } from "./aggregate.ts";
import { defaultStore } from "./otel-receiver.ts";
import { readStoreLight } from "./store.ts";
import type { TraceEvent } from "./store.ts";
import { CHECK_KINDS, checkKindOf } from "./check-kind.ts";
import type { CheckKind } from "./check-kind.ts";

export const DEFINITIONS = [
  "RUN: one session (`event.session`). Its turns are those in the window; a subagent's (sidechain) turns are left out.",
  "CHECK TIME: the `toolMs` of a turn whose `toolCall.commands` holds a check. A turn counts once, toward the kind of its first such command, so the kinds add up to `all`.",
  "KINDS, read off the command head, for scripts run by pnpm or npm: `check-changed` (`[run] check:changed`), `test` (`[run] test` or `ui:test`, `rstest`, `vitest`), `lint` (`[run] lint`, `eslint`), `typecheck` (`[run] typecheck` or `ui:typecheck`, `tsc`); a program also behind a runner (`pnpm`, `exec` and their like).",
  "A FLOOR: one command of a line is read, its first check, so a line's whole time counts toward that check (`pnpm test && pnpm run lint` is `test`); a command run another way (`node --test`, `bash -c`, a script that runs checks) is none, and a call run in the background is timed to its launch, not its end.",
  "MEASURED RUN: every turn of it in the window that has a tool time names its tool call. A run with a turn that does not, or with no turn stored with `toolCall` (stored before the field, or a Codex session), is UNMEASURED, listed apart and in no figure: never zero.",
];

const MEDIAN = 50;
const P90 = 90;
const MS_PER_SECOND = 1000;

export type Figures = { runsWithTime: number; medianMs: number | null; p90Ms: number | null; totalMs: number | null };
export type CheckTime = { measuredRuns: number; unmeasuredRuns: string[]; kinds: Record<CheckKind | "all", Figures> };
export type Window = { since?: number; until?: number };

/**
 * HEY-134: how long a run spent in local checks. A turn's `toolMs` says how long its tool call took and `toolCall.commands` says what ran, and this sums the one by the other.
 * `node src/trace/check-time.ts [--store <events.ndjson>] [--since <ISO>] [--until <ISO>] [--json]` reads the store as it stands (it ingests nothing) and prints, for each kind of
 * check and for all four together, the runs that spent any time in it and the median, p90 and total time per measured run.
 * @param argv the words after the program name
 */
export function main(argv: string[] = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: { store: { type: "string" }, since: { type: "string" }, until: { type: "string" }, json: { type: "boolean" } } });
  const storePath = values.store ?? defaultStore();
  if (!existsSync(storePath)) throw new Error(`check-time: no trace store at ${storePath}`);
  const window = { since: timeFlag("since", values.since), until: timeFlag("until", values.until) };
  const report = checkTime(readStoreLight(storePath).events, window);
  process.stdout.write(`${values.json ? JSON.stringify(report) : renderCheckTime(report, window)}\n`);
}

/** The time `value` of the `--since` or `--until` flag called `name`, in ms. */
function timeFlag(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const at = Date.parse(value);
  if (Number.isNaN(at)) throw new Error(`check-time: --${name} is not an ISO time: ${value}`);
  return at;
}

/**
 * The check time per run of the turns in `window`.
 * @param events the store's events
 */
export function checkTime(events: TraceEvent[], window: Window = {}): CheckTime {
  const runs = [...turnsByRun(events, window)];
  const unmeasured = runs.filter(([, turns]) => !isMeasured(turns));
  const measured = runs.filter(([, turns]) => isMeasured(turns)).map(([, turns]) => turns);
  return { measuredRuns: measured.length, unmeasuredRuns: unmeasured.map(([session]) => session).sort(), kinds: kindFigures(measured) };
}

/** The main-thread turns of `events` from `since` to before `until`, by the session that took them. */
function turnsByRun(events: TraceEvent[], { since = -Infinity, until = Infinity }: Window): Map<string, TraceEvent[]> {
  const runs = new Map<string, TraceEvent[]>();
  for (const turn of events.filter((event) => event.kind === "turn" && event.sidechain !== true && event.at >= since && event.at < until)) {
    const run = runs.get(turn.session);
    if (run) run.push(turn);
    else runs.set(turn.session, [turn]);
  }
  return runs;
}

/** Whether every tool time of the run's `turns` names its call, and at least one turn was stored with the field: a run wholly from before it says nothing. */
const isMeasured = (turns: TraceEvent[]) => turns.some((turn) => turn.toolCall !== undefined) && !turns.some(isUnnamed);

/** Whether `turn` has a tool time, or no record of whether it had one, and names no call. */
const isUnnamed = (turn: TraceEvent) => turn.toolCall === undefined && turn.toolMs !== null;

/** @param runs the turns of each measured run */
function kindFigures(runs: TraceEvent[][]): CheckTime["kinds"] {
  const figuresFor = (wanted: readonly CheckKind[]) => figuresOf(runs.map((turns) => timeIn(turns, wanted)));
  const each = Object.fromEntries(CHECK_KINDS.map((kind) => [kind, figuresFor([kind])])) as Record<CheckKind, Figures>;
  return { ...each, all: figuresFor(CHECK_KINDS) };
}

/** @param perRun the time of one kind in each measured run */
function figuresOf(perRun: number[]): Figures {
  return {
    runsWithTime: perRun.filter((ms) => ms > 0).length, medianMs: nearestRank(perRun, MEDIAN), p90Ms: nearestRank(perRun, P90),
    totalMs: perRun.length === 0 ? null : perRun.reduce((sum, ms) => sum + ms, 0),
  };
}

/** The tool time of the `turns` whose check is of a `wanted` kind. */
function timeIn(turns: TraceEvent[], wanted: readonly CheckKind[]): number {
  const kinds: readonly (CheckKind | null)[] = wanted;
  const ofKind = turns.filter((turn) => kinds.includes(kindOfTurn(turn)));
  return ofKind.reduce((sum, turn) => sum + (turn.toolMs ?? 0), 0);
}

const kindOfTurn = (turn: TraceEvent): CheckKind | null => (turn.toolCall?.commands ?? []).map(checkKindOf).find((kind) => kind !== null) ?? null;

/** `report` as printed text, under the window from `since` to `until` it was read over. */
export function renderCheckTime(report: CheckTime, { since, until }: Window = {}): string {
  const rows = Object.entries(report.kinds)
    .map(([kind, figures]) => `| ${kind} | ${figures.runsWithTime} | ${seconds(figures.medianMs)} | ${seconds(figures.p90Ms)} | ${seconds(figures.totalMs)} |`);
  return [
    "TRACE CHECK TIME (a reading at a moment: re-run it, do not quote it)", "",
    "DEFINITIONS", ...DEFINITIONS.map((line) => `- ${line}`), "",
    `Window ${bound(since, "the first turn")} to ${bound(until, "the last turn")}. Runs measured: ${report.measuredRuns}.`,
    `Runs unmeasured (stored before the field, or Codex): ${listed(report.unmeasuredRuns)}.`, "",
    "| check | runs with time | median per measured run | p90 per measured run | total |", "|---|---:|---:|---:|---:|", ...rows,
  ].join("\n");
}

const seconds = (ms: number | null) => (ms === null ? "not derivable" : `${(ms / MS_PER_SECOND).toFixed(1)} s`);

const bound = (at: number | undefined, open: string) => (at === undefined ? open : new Date(at).toISOString());

const listed = (sessions: string[]) => (sessions.length === 0 ? "0" : `${sessions.length}: ${sessions.join(", ")}`);

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
