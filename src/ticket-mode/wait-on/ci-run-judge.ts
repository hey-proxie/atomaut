/**
 * module: HEY-264 -- a leaf of ticket mode, run by no command: whether a declared wait on a CI run, one of its jobs or one of its artifacts is over, and the words for it. PURE: the code host reports facts (contract 4.14), the caller reads them
 * and hands them in with the time, and this judges them.
 */
import type { CiJob, CiRun, RunArtifact } from "../../plugins/contracts/code-host.ts";
import { type CiFacts, type CiRunWait, type Settled, oneLine } from "./wait-types.ts";

/** How long every unfinished job of a run has been queued, at the least, before the run reads as stuck. */
export const STUCK_AFTER_MS = 15 * 60_000;

/** The most jobs a sentence names before it counts the rest. */
const NAMED_JOBS = 10;

const MINUTE_MS = 60_000;

/** A conclusion that is a pass. */
const PASSING = new Set(["success", "skipped", "neutral"]);

/** An item as judged: where it stands, and what the sentence about it needs. */
export type CiJudged = Readonly<{ status: Settled; facts: CiFacts }>;

/** A run as judged, which the words are made of. */
export type CiSaid = Readonly<{ run: CiRun; status: Settled; facts?: CiFacts }>;

/** When a whole run is judged, and whether its worker has been told that a run is stuck, by {@link stuckKey}. */
export type StuckAsk = Readonly<{ now: number; told: (key: string) => boolean }>;

/** The facts of a reading that says nothing beyond its run. */
const WHOLE_RUN: CiFacts = { what: "run" };

type StuckFacts = Extract<CiFacts, { what: "stuck" }>;
type JobsFacts = Extract<CiFacts, { what: "job" }>;
type ArtifactFacts = Extract<CiFacts, { what: "artifact" }>;

const passes = (conclusion: string | null): boolean => conclusion !== null && PASSING.has(conclusion);
const allCompleted = (jobs: readonly CiJob[]): boolean => jobs.length > 0 && jobs.every((job) => job.status === "completed");

/**
 * The key a stuck run is remembered as told by: the run and its attempt, since a re-run is a new set of jobs. PURE.
 * @param wait the run waited on
 * @param attempt the run's latest attempt
 * @returns the key
 */
export const stuckKey = (wait: CiRunWait, attempt: number): string => `${wait.repository}#${wait.runId}@${attempt}`;

/**
 * A whole run: finished or failed by its conclusion once it has completed. Before that it is failed only when it is stuck and its worker has not heard so of this attempt. PURE.
 * @param wait the run waited on
 * @param run the run as read
 * @param ask the time, and what the worker was told
 * @returns the judged run
 */
export function judgeWholeRun(wait: CiRunWait, run: CiRun, ask: StuckAsk): CiJudged {
  if (run.status === "completed") return { status: passes(run.conclusion) ? "finished" : "failed", facts: WHOLE_RUN };
  const facts = stuckFacts(wait, run, ask.now);
  return facts === null || ask.told(facts.key) ? { status: "pending", facts: WHOLE_RUN } : { status: "failed", facts };
}

/**
 * The jobs done and those with no runner of a run that has not completed and can no longer pass: a job ended in other than a pass, none is running, and every job not completed has been `queued` (not `waiting`, which an approval or a concurrency
 * group holds) for more than {@link STUCK_AFTER_MS}. Null otherwise, and for a queued job whose time the host does not give. PURE.
 * @param wait the run waited on
 * @param run the run, not completed
 * @param now the time
 * @returns the facts of the stuck run, or null
 */
function stuckFacts(wait: CiRunWait, run: CiRun, now: number): StuckFacts | null {
  const jobs = run.jobList ?? [];
  const done = jobs.filter((job) => job.status === "completed");
  const open = jobs.filter((job) => job.status !== "completed");
  if (run.attempt === undefined || open.length === 0 || done.every((job) => passes(job.conclusion))) return null;
  const idle = open.map((job) => ({ name: job.name, forMs: queuedFor(job, now) }));
  return idle.every(({ forMs }) => forMs > STUCK_AFTER_MS) ? { what: "stuck", key: stuckKey(wait, run.attempt), attempt: run.attempt, done, idle } : null;
}

/**
 * How long a job has been queued, or not a number for one that is not queued or whose time is not given.
 * @param job a job of the run
 * @param now the time
 * @returns the milliseconds
 */
const queuedFor = (job: CiJob, now: number): number => (job.status === "queued" && job.queuedAt !== null ? now - Date.parse(job.queuedAt) : Number.NaN);

/**
 * One job of a run, by name: over when every job of that name has completed, and failed when any of them did not pass, or when the run completed without it. PURE.
 * @param run the run as read
 * @param jobs the run's jobs
 * @param name the name waited on
 * @returns the judged job
 */
export function judgeJob(run: CiRun, jobs: readonly CiJob[], name: string): CiJudged {
  const named = jobs.filter((job) => job.name === name);
  const facts: CiFacts = { what: "job", jobs: named, all: [...new Set(jobs.map((job) => job.name))] };
  if (allCompleted(named)) return { status: named.every((job) => passes(job.conclusion)) ? "finished" : "failed", facts };
  return { status: run.status === "completed" ? "failed" : "pending", facts };
}

/**
 * The artifact of a run whose current attempt started at `startedAt`: there once an unexpired one of that name was created at or after that time, whatever the run's state (the host gives no attempt number on an artifact), and failed when the run
 * completed without one. PURE.
 * @param run the run as read
 * @param startedAt when the latest attempt started (ISO time)
 * @param artifacts the run's artifacts of the name, of any attempt
 * @returns the judged artifact
 */
export function judgeArtifact(run: CiRun, startedAt: string, artifacts: readonly RunArtifact[]): CiJudged {
  const since = Date.parse(startedAt);
  const ofThisAttempt = artifacts.filter((artifact) => Date.parse(artifact.createdAt) >= since);
  const there = ofThisAttempt.find((artifact) => !artifact.expired);
  if (there !== undefined) return { status: "finished", facts: { what: "artifact", createdAt: there.createdAt, unusable: null } };
  const olderOnly = artifacts.length > 0 ? "older" : null;
  return { status: run.status === "completed" ? "failed" : "pending", facts: { what: "artifact", createdAt: null, unusable: ofThisAttempt.length > 0 ? "expired" : olderOnly } };
}

/**
 * What the wake prompt says of a run, job or artifact reading. PURE.
 * @param subject the wait's subject, as the sentence opens with it
 * @param said the run and how the item was judged
 * @returns the sentence
 */
export function ciLine(subject: string, said: CiSaid): string {
  const { run, status, facts = WHOLE_RUN } = said;
  switch (facts.what) {
    case "job": return jobLine(subject, said, facts);
    case "artifact": return artifactLine(subject, said, facts);
    case "stuck": return stuckLine(subject, run, facts);
    case "run": return status !== "pending" && run.status === "completed" ? `${subject} (${run.name}) concluded ${run.conclusion}: ${run.url}` : goingLine(subject, run);
  }
}

/**
 * A run that has not completed: queued or running, with its jobs done.
 * @param subject the wait's subject
 * @param run a run that is queued or running
 * @returns the sentence
 */
const goingLine = (subject: string, run: CiRun): string => `${subject} (${run.name}) is ${runState(run)}${run.jobs === null ? "" : `, ${run.jobs.done} of ${run.jobs.total} jobs done`}: ${run.url}`;

/**
 * A job's sentence: how it concluded, where it stands, or how the run ended without it.
 * @param subject the wait's subject
 * @param said the run and how the job was judged
 * @param facts the jobs of the name
 * @returns the sentence
 */
function jobLine(subject: string, said: CiSaid, facts: JobsFacts): string {
  const { run, status } = said;
  if (allCompleted(facts.jobs)) return `${subject} concluded ${conclusionOf(facts.jobs)}: ${run.url}`;
  if (status === "pending") return `${subject} is ${jobState(facts.jobs)}: ${run.url}`;
  const without = facts.jobs.length > 0 ? "before the job finished" : `and has no job of that name; its jobs are ${listed(facts.all) || "none"}`;
  return `${subject}: the run concluded ${run.conclusion} ${without}: ${run.url}`;
}

/** What is said of an artifact of the name that cannot be downloaded or is not this attempt's. */
const UNUSABLE = { older: "; an artifact of that name exists from an older attempt", expired: "; an artifact of that name has expired" } as const;

/**
 * An artifact's sentence: there, not there yet, or how the run ended without it.
 * @param subject the wait's subject
 * @param said the run and how the artifact was judged
 * @param facts when it was created, or why one of its name will not do
 * @returns the sentence
 */
function artifactLine(subject: string, said: CiSaid, facts: ArtifactFacts): string {
  const { run, status } = said;
  if (status === "finished") return `${subject} is there (created ${facts.createdAt}): ${run.url}`;
  if (status === "pending") return `${subject} is not there yet: ${run.url}`;
  return `${subject}: the run concluded ${run.conclusion} without it${facts.unusable === null ? "" : UNUSABLE[facts.unusable]}: ${run.url}`;
}

/**
 * A stuck run's sentence: the jobs done with their conclusions, failures first, and those with no runner and for how long.
 * @param subject the wait's subject
 * @param run the stuck run, for its name and address
 * @param facts the jobs done and those with no runner
 * @returns the sentence
 */
function stuckLine(subject: string, run: CiRun, facts: StuckFacts): string {
  const failuresFirst = [...facts.done].sort((a, b) => Number(passes(a.conclusion)) - Number(passes(b.conclusion)));
  const done = listed(failuresFirst.map((job) => `${job.name} (${job.conclusion})`));
  const idle = listed(facts.idle.map((job) => `${job.name} (queued ${Math.floor(job.forMs / MINUTE_MS)} min)`));
  return `${subject} (${run.name}) is stuck on attempt ${facts.attempt}: done: ${done}; no runner: ${idle}: ${run.url}`;
}

/**
 * What the card says in brackets after a run, job or artifact. PURE.
 * @param said the run and how the item was judged
 * @returns the words
 */
export function ciDetail(said: CiSaid): string {
  const { run, facts = WHOLE_RUN } = said;
  switch (facts.what) {
    case "job": return jobDetail(said, facts);
    case "artifact": return artifactDetail(said);
    case "stuck": return `stuck: no runner for ${facts.idle.length} of its jobs`;
    case "run": return run.status === "completed" ? run.conclusion ?? "completed" : `${runState(run)}${jobCount(run)}`;
  }
}

/**
 * A job's brackets: its own state and the run's while it is pending, else how it ended.
 * @param said the run and how the job was judged
 * @param facts the jobs of the name
 * @returns the words
 */
function jobDetail(said: CiSaid, facts: JobsFacts): string {
  if (said.status === "pending") return `${jobState(facts.jobs)}; ${going(said.run)}`;
  return allCompleted(facts.jobs) ? conclusionOf(facts.jobs) : "the run ended without it";
}

/**
 * An artifact's brackets.
 * @param said the run and how the artifact was judged
 * @returns the words
 */
function artifactDetail(said: CiSaid): string {
  if (said.status === "pending") return `not there yet; ${going(said.run)}`;
  return said.status === "finished" ? "there" : "the run ended without it";
}

const runState = (run: CiRun): string => (run.status === "queued" ? "queued" : "running");
const jobCount = (run: CiRun): string => (run.jobs === null ? "" : `, ${run.jobs.done} of ${run.jobs.total} jobs`);
const going = (run: CiRun): string => `run ${runState(run)}${jobCount(run)}`;

/**
 * Where a job that has not completed stands, as GitHub lists it: it lists no job until the jobs it needs are done.
 * @param jobs the jobs of the name
 * @returns the state
 */
function jobState(jobs: readonly CiJob[]): string {
  if (jobs.length === 0) return "not listed yet";
  if (jobs.some((job) => job.status === "in_progress")) return "running";
  return jobs.some((job) => job.status === "queued") ? "queued" : "waiting";
}

/**
 * The conclusion that says how jobs of one name ended: the first that is not a pass, else the first.
 * @param jobs the jobs of the name, all completed
 * @returns the conclusion
 */
const conclusionOf = (jobs: readonly CiJob[]): string => (jobs.find((job) => !passes(job.conclusion)) ?? jobs[0])?.conclusion ?? "with no conclusion";

/**
 * The first {@link NAMED_JOBS} of `items` on one line, with a count of the rest.
 * @param items the names
 * @returns the list
 */
function listed(items: readonly string[]): string {
  const rest = items.length - NAMED_JOBS;
  return `${items.slice(0, NAMED_JOBS).map(oneLine).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
}
