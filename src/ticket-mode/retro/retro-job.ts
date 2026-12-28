// @ts-check
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { attemptAsync } from "../../lib/attempt.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "../outcomes/outcome-record.ts";
import { askHeadless, headlessArguments } from "../readiness/headless-claude.ts";
import type { ClaudeBounds, HeadlessExec } from "../readiness/headless-claude.types.ts";
import { RETRO_DAYS, retroEvidence } from "./evidence.ts";
import { mergeLessons, readLessons, reposWithLessons, writeLessons } from "./lessons-store.ts";
import type { Proposal } from "./lessons-store.types.ts";
import type { RepositoryRetroInput, RetroAsk, RetroDependencies, RetroPromptInput, RetroStateFile, RetroSweep } from "./retro-job.types.ts";
import { proposalsOf, replyOf, retroPrompt } from "./retro-prompt.ts";
export { HEADLESS_ENV as RETRO_ENV } from "../readiness/headless-claude.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The model the retro asks. One run a day per repository with items. */
export const RETRO_MODEL = "sonnet";

/** The longest one repository's retro may run before it is cut. */
const RETRO_TIMEOUT_MS = 15 * 60 * 1000;
/**
 * The file the day of the last retro is kept in.
 *
 * @param stateDirectory the board's state directory
 */
export const retroStatePath = (stateDirectory: string): string => join(stateDirectory, "tickets", "lessons-retro.json");

/** The UTC date of `at`, as `YYYY-MM-DD`. PURE. */
const dateOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * The board's sweep: when `tickets.lessons` is on and no retro has run today, run one.
 * The day is written before the model is asked, so a retro that fails is tried again tomorrow, not every sweep of today (each try is a model run).
 * The model runs under an async exec and its reads are a few local files, so the board's loop is not held; a sweep is not started over one still running.
 *
 * @param dependencies the switch, state directory, run logs, model, clock and log the retro uses
 */
export function retroSweep(dependencies: RetroDependencies): RetroSweep {
  return async () => {
    if (!dependencies.on()) return;
    const now = dependencies.now();
    if (lastRan(dependencies.stateDir) === dateOf(now)) return;
    recordRan(dependencies.stateDir, dateOf(now));
    await runRetro(dependencies, now);
  };
}

function recordRan(stateDirectory: string, day: string): void {
  const path = retroStatePath(stateDirectory);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ ranOn: day })}\n`);
}

/**
 * The day the last retro ran, or null when none has: the file does not exist yet. A file that exists and cannot be read, or holds no day, THROWS naming it (A11-358: unreadable is an error, not
 * absent), so no retro runs and no model is asked until it is repaired or removed; the board's sweep says the failure.
 * An unreadable file is not read as never run, which would ask the model again.
 *
 * @param stateDirectory the board's state directory
 */
function lastRan(stateDirectory: string): string | null {
  const path = retroStatePath(stateDirectory);
  if (!existsSync(path)) return null;
  const { ranOn } = stateIn(path);
  if (typeof ranOn !== "string") throw new TypeError(`${path} names no day the retro last ran, so no retro runs until it is repaired or removed`);
  return ranOn;
}

/** The retro's state file at `path`, parsed; throws naming it when it cannot be read or is not JSON. */
function stateIn(path: string): RetroStateFile {
  try {
    return (JSON.parse(readFileSync(path, "utf8")) ?? {}) as RetroStateFile;
  } catch (error) {
    throw new Error(`${path} cannot be read, so no retro runs until it is repaired or removed: ${(error as Error).message}`, { cause: error });
  }
}

/**
 * One retro at `now`: every repository with items or a lessons file has its lessons merged and written. One that fails is said, and the others go on.
 * Every repository with a lessons file is retro'd, even with nothing to read, so its stale lessons still expire.
 *
 * @param dependencies the retro's dependencies, see {@link RetroDependencies}
 * @param now the time the retro runs at, in milliseconds
 */
export async function runRetro(dependencies: RetroDependencies, now: number): Promise<void> {
  const records = latestOutcomes(readOutcomes(outcomesPath(dependencies.stateDir)));
  const evidence = retroEvidence({ records, runLog: dependencies.runLog(), since: now - RETRO_DAYS * DAY_MS });
  const repos = [...new Set([...evidence.keys(), ...reposWithLessons(dependencies.stateDir)])].toSorted(compareCodeUnits);
  for (const repository of repos) {
    const ran = await attemptAsync(() => retroOne(dependencies, repository, { items: evidence.get(repository) ?? [], now }));
    if (!ran.ok) dependencies.log(`the retro of ${repository} failed: ${(ran.error as Error).message}`);
  }
}

/**
 * One repository's retro. The file is read again once the model has answered, which takes minutes, so a person's edit or delete on the board meanwhile is kept: an edited lesson keeps the
 * person's text, and a proposal that names a lesson deleted meanwhile is dropped, not written back as a new one.
 *
 * @param dependencies the retro's dependencies, see {@link RetroDependencies}
 * @param repository the repository whose lessons are retro'd
 * @param input the retro's items from the repository's recent runs, and the time the retro runs at
 * @param input.items the repository's retro items from its recent runs
 * @param input.now the time the retro runs at, in milliseconds
 */
async function retroOne(dependencies: RetroDependencies, repository: string, input: RepositoryRetroInput): Promise<void> {
  const { items, now } = input;
  const asked = readLessons(dependencies.stateDir, repository);
  const proposals = items.length === 0 ? [] : await askFor(dependencies, repository, { lessons: asked, items });
  const latest = readLessons(dependencies.stateDir, repository);
  const deleted = new Set(asked.map(({ id }) => id).filter((id) => latest.every((lesson) => lesson.id !== id)));
  const kept = proposals.filter(({ id }) => id === undefined || !deleted.has(id));
  writeLessons(dependencies.stateDir, repository, mergeLessons(latest, kept, { now, newId: (n) => `L${now.toString(36)}-${n}` }));
}

/**
 * The model's checked proposals for `repo`, or none when its answer cannot be read, which is said.
 * An answer that cannot be read keeps the repository's lessons as they were, but for those that expire.
 *
 * @param dependencies the retro's dependencies, see {@link RetroDependencies}
 * @param repository the repository whose lessons are retro'd
 * @param input the repository's lessons before the model answers, and its items
 * @param input.lessons the repository's lessons before the model answers
 * @param input.items the repository's retro items from its recent runs
 */
async function askFor(dependencies: RetroDependencies, repository: string, input: RetroPromptInput): Promise<Proposal[]> {
  const { lessons, items } = input;
  const answer = await dependencies.ask(retroPrompt(repository, lessons, items));
  const reply = answer.status === 0 ? replyOf(answer.stdout) : null;
  const proposals = reply === null ? null : proposalsOf(reply, new Set(items.map((item) => item.run)), lessons);
  if (proposals === null) dependencies.log(`the retro of ${repository} got no answer it could read (exit ${String(answer.status)}): ${(answer.stderr || answer.stdout).trim().split("\n", 1)[0] ?? ""}`);
  return proposals ?? [];
}

/** The most the retro's model run may spend, in dollars. */
const RETRO_MAX_BUDGET_USD = 2;

const RETRO_BOUNDS: ClaudeBounds = { model: RETRO_MODEL, maxBudgetUsd: RETRO_MAX_BUDGET_USD, timeoutMs: RETRO_TIMEOUT_MS };

/** The headless `claude` the retro asks (`headless-claude.ts`), within the retro's bounds. */
export const claudeArguments = (): string[] => headlessArguments(RETRO_BOUNDS);

/**
 * Ask `claude` through `exec` (the board passes `realExecAsync`), in `stateDir`, the prompt on stdin, within the retro's bounds: cut at {@link RETRO_TIMEOUT_MS}.
 * @param exec runs the command
 * @param stateDirectory the directory the command runs in
 */
export const askClaude = (exec: HeadlessExec, stateDirectory: string): RetroAsk => askHeadless(exec, stateDirectory, RETRO_BOUNDS);
