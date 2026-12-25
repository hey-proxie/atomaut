// @ts-check
/**
 * What the scheduled-runs source remembers (HEY-342): `scheduled-runs.json` in the board's state directory, by repository (`owner/name`) when its scheduled runs were last listed, and each workflow found red or cleared. It is on disk so
 * that "once an hour" survives a restart, and because one listing sees only the newest runs: a quiet workflow that left that window is still red. Written whole, beside the old file, then renamed over it.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * A workflow whose newest scheduled run failed: its `name`, the run that opened this red spell (`episodeRun`, created at `since`), the newest failed scheduled run (`scheduledRun`, created at `scheduledAt`), the failed run its error
 * lines are of (`shownRun`), and those lines: the first one, or null when none could be read, and the last ones.
 */
export type RedWorkflow = Readonly<{ name: string; episodeRun: number; since: number; scheduledRun: number; scheduledAt: number; shownRun: number; firstError: string | null; errorLines: readonly string[] }>;

/** A red workflow that a run other than a scheduled one passed: the failed scheduled run, still the newest of its schedule, is not reported again. */
export type ClearedWorkflow = Readonly<{ clearedRun: number; clearedAt: number }>;

export type WorkflowRecord = RedWorkflow | ClearedWorkflow;

/** One repository: when its scheduled runs were last listed (ms), when its red workflows were last checked, and its workflows by path. */
export type RepositoryRecord = Readonly<{ listedAt: number; checkedAt?: number; workflows: Readonly<Record<string, WorkflowRecord>> }>;

export type ScheduledRunsRecord = Readonly<Record<string, RepositoryRecord>>;

/** The file the record is kept in, in the board's state directory `stateDir`. */
export const scheduledRunsPath = (stateDir: string): string => join(stateDir, "scheduled-runs.json");

/** Whether a workflow's `record` is of a red one. PURE. */
export const isRed = (record: WorkflowRecord): record is RedWorkflow => !("clearedRun" in record);

/** The red workflows of `record`, each with its repository and path. PURE. */
export const redWorkflows = (record: ScheduledRunsRecord): Readonly<{ repository: string; path: string; red: RedWorkflow }>[] =>
  Object.entries(record).flatMap(([repository, { workflows }]) => Object.entries(workflows).flatMap(([path, red]) => (isRed(red) ? [{ repository, path, red }] : [])));

/** The address of run `runId` of `repository`, built from the two rather than copied from the host's answer. PURE. */
export const runAddress = (repository: string, runId: number): string => `https://github.com/${repository}/actions/runs/${runId}`;

/** The record in the file at `path`, or none when there is no file. A file that cannot be read THROWS: read as empty, a red workflow in it would be forgotten. */
export function loadScheduledRuns(path: string): ScheduledRunsRecord {
  if (!existsSync(path)) return {};
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(parsed)) throw new Error(`${path} is not a record of the scheduled runs that failed`);
  return parsed;
}

/** Replace the record in the file at `path` with `record`: written beside the old file, then renamed over it. */
export function saveScheduledRuns(path: string, record: ScheduledRunsRecord): void {
  const next = `${path}.next`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(next, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(next, path);
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether `value` is what {@link saveScheduledRuns} writes. PURE. */
const isRecord = (value: unknown): value is ScheduledRunsRecord => isPlainObject(value) && Object.values(value).every(isRepository);

const isRepository = (value: unknown): boolean =>
  isPlainObject(value) && typeof value.listedAt === "number" && isPlainObject(value.workflows) && Object.values(value.workflows).every(isWorkflow);

const isWorkflow = (value: unknown): boolean => isPlainObject(value) && (typeof value.clearedRun === "number" ? typeof value.clearedAt === "number" : isRedShape(value));

function isRedShape({ name, episodeRun, since, scheduledRun, scheduledAt, shownRun, firstError, errorLines }: Record<string, unknown>): boolean {
  const numbers = [episodeRun, since, scheduledRun, scheduledAt, shownRun].every((each) => typeof each === "number");
  return numbers && typeof name === "string" && (firstError === null || typeof firstError === "string") && Array.isArray(errorLines) && errorLines.every((line) => typeof line === "string");
}
