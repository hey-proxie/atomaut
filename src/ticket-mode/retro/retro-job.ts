// @ts-check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attemptAsync } from "../../lib/attempt.ts";
import type { ExecResult } from "../../plugins/manifest.types.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "../outcomes/outcome-record.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { RETRO_DAYS, retroEvidence, type RetroItem } from "./evidence.ts";
import { type Lesson, mergeLessons, type Proposal, readLessons, reposWithLessons, writeLessons } from "./lessons-store.ts";
import { proposalsOf, replyOf, retroPrompt } from "./retro-prompt.ts";
import { askHeadless, headlessArguments } from "../readiness/headless-claude.ts";
import type { ClaudeBounds, HeadlessExec } from "../readiness/headless-claude.types.ts";
export { HEADLESS_ENV as RETRO_ENV } from "../readiness/headless-claude.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The model the retro asks. One run a day per repository with items. */
export const RETRO_MODEL = "sonnet";

/** The longest one repository's retro may run before it is cut. */
const RETRO_TIMEOUT_MS = 15 * 60 * 1000;

export type RetroDeps = Readonly<{
  /** Whether `tickets.lessons` is on. */
  on: () => boolean;
  stateDir: string;
  /** The queue's run logs, by ticket key. */
  runLog: () => Readonly<Record<string, readonly RunEvent[]>>;
  /** Ask the model `prompt`, headless: the board's is {@link askClaude}. */
  ask: (prompt: string) => Promise<ExecResult>;
  now: () => number;
  log: (line: string) => void;
}>;

/**
 * The file the day of the last retro is kept in.
 *
 * @param stateDir the board's state directory
 */
export const retroStatePath = (stateDir: string): string => join(stateDir, "tickets", "lessons-retro.json");

/** The UTC date of `at`, as `YYYY-MM-DD`. PURE. */
const dateOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * The board's sweep: when `tickets.lessons` is on and no retro has run today, run one.
 * The day is written before the model is asked, so a retro that fails is tried again tomorrow, not every sweep of today (each try is a model run).
 * The model runs under an async exec and its reads are a few local files, so the board's loop is not held; a sweep is not started over one still running.
 *
 * @param deps the switch, state directory, run logs, model, clock and log the retro uses
 */
export function retroSweep(deps: RetroDeps): () => Promise<void> {
  return async () => {
    if (!deps.on()) return;
    const now = deps.now();
    if (lastRan(deps.stateDir) === dateOf(now)) return;
    recordRan(deps.stateDir, dateOf(now));
    await runRetro(deps, now);
  };
}

function recordRan(stateDir: string, day: string): void {
  const path = retroStatePath(stateDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ranOn: day })}\n`);
}

/**
 * The day the last retro ran, or null when none has: the file does not exist yet. A file that exists and cannot be read, or holds no day, THROWS naming it (A11-358: unreadable is an error, not
 * absent), so no retro runs and no model is asked until it is repaired or removed; the board's sweep says the failure.
 * An unreadable file is not read as never run, which would ask the model again.
 *
 * @param stateDir the board's state directory
 */
function lastRan(stateDir: string): string | null {
  const path = retroStatePath(stateDir);
  if (!existsSync(path)) return null;
  const { ranOn } = stateIn(path);
  if (typeof ranOn !== "string") throw new Error(`${path} names no day the retro last ran, so no retro runs until it is repaired or removed`);
  return ranOn;
}

/** The retro's state file at `path`, parsed; throws naming it when it cannot be read or is not JSON. */
function stateIn(path: string): { ranOn?: unknown } {
  try {
    return (JSON.parse(readFileSync(path, "utf8")) ?? {}) as { ranOn?: unknown };
  } catch (error) {
    throw new Error(`${path} cannot be read, so no retro runs until it is repaired or removed: ${(error as Error).message}`);
  }
}

/**
 * One retro at `now`: every repository with items or a lessons file has its lessons merged and written. One that fails is said, and the others go on.
 * Every repository with a lessons file is retro'd, even with nothing to read, so its stale lessons still expire.
 *
 * @param deps the retro's dependencies, see {@link RetroDeps}
 * @param now the time the retro runs at, in milliseconds
 */
export async function runRetro(deps: RetroDeps, now: number): Promise<void> {
  const evidence = retroEvidence({ records: latestOutcomes(readOutcomes(outcomesPath(deps.stateDir))), runLog: deps.runLog(), since: now - RETRO_DAYS * DAY_MS });
  const repos = [...new Set([...evidence.keys(), ...reposWithLessons(deps.stateDir)])].sort();
  for (const repo of repos) {
    const ran = await attemptAsync(() => retroOne(deps, repo, { items: evidence.get(repo) ?? [], now }));
    if (!ran.ok) deps.log(`the retro of ${repo} failed: ${(ran.error as Error).message}`);
  }
}

/**
 * One repository's retro. The file is read again once the model has answered, which takes minutes, so a person's edit or delete on the board meanwhile is kept: an edited lesson keeps the
 * person's text, and a proposal that names a lesson deleted meanwhile is dropped, not written back as a new one.
 *
 * @param deps the retro's dependencies, see {@link RetroDeps}
 * @param repo the repository whose lessons are retro'd
 * @param input the retro's items from the repository's recent runs, and the time the retro runs at
 * @param input.items the repository's retro items from its recent runs
 * @param input.now the time the retro runs at, in milliseconds
 */
async function retroOne(deps: RetroDeps, repo: string, input: { items: readonly RetroItem[]; now: number }): Promise<void> {
  const { items, now } = input;
  const asked = readLessons(deps.stateDir, repo);
  const proposals = items.length === 0 ? [] : await askFor(deps, repo, { lessons: asked, items });
  const latest = readLessons(deps.stateDir, repo);
  const deleted = new Set(asked.map(({ id }) => id).filter((id) => !latest.some((lesson) => lesson.id === id)));
  const kept = proposals.filter(({ id }) => id === undefined || !deleted.has(id));
  writeLessons(deps.stateDir, repo, mergeLessons(latest, kept, { now, newId: (n) => `L${now.toString(36)}-${n}` }));
}

/**
 * The model's checked proposals for `repo`, or none when its answer cannot be read, which is said.
 * An answer that cannot be read keeps the repository's lessons as they were, but for those that expire.
 *
 * @param deps the retro's dependencies, see {@link RetroDeps}
 * @param repo the repository whose lessons are retro'd
 * @param input the repository's lessons before the model answers, and its items
 * @param input.lessons the repository's lessons before the model answers
 * @param input.items the repository's retro items from its recent runs
 */
async function askFor(deps: RetroDeps, repo: string, input: { lessons: readonly Lesson[]; items: readonly RetroItem[] }): Promise<Proposal[]> {
  const { lessons, items } = input;
  const answer = await deps.ask(retroPrompt(repo, lessons, items));
  const reply = answer.status === 0 ? replyOf(answer.stdout) : null;
  const proposals = reply === null ? null : proposalsOf(reply, new Set(items.map((item) => item.run)), lessons);
  if (proposals === null) deps.log(`the retro of ${repo} got no answer it could read (exit ${String(answer.status)}): ${(answer.stderr || answer.stdout).trim().split("\n")[0] ?? ""}`);
  return proposals ?? [];
}

/** The most the retro's model run may spend, in dollars. */
const RETRO_MAX_BUDGET_USD = 2;

const RETRO_BOUNDS: ClaudeBounds = { model: RETRO_MODEL, maxBudgetUsd: RETRO_MAX_BUDGET_USD, timeoutMs: RETRO_TIMEOUT_MS };

/** The headless `claude` the retro asks (`headless-claude.ts`), within the retro's bounds. */
export const claudeArgs = (): string[] => headlessArguments(RETRO_BOUNDS);

/** Ask `claude` through `exec` (the board passes `realExecAsync`), in `stateDir`, the prompt on stdin, within the retro's bounds: cut at {@link RETRO_TIMEOUT_MS}. */
export const askClaude = (exec: HeadlessExec, stateDir: string): ((prompt: string) => Promise<ExecResult>) => askHeadless(exec, stateDir, RETRO_BOUNDS);
