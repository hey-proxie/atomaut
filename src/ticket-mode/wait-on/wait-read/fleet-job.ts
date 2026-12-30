// @ts-check
/** A wait on a fleet job, read from the job service's status. */
import type { FleetJobWait, JobFacts,Progress, Reading } from "../index.types.ts";
import type { WaitSeams } from "../wait-read.types.ts";
import { attempt, isObject, parsedStatus, textOf,unreadable, whyOf } from "./read-values.ts";

const isCount = (value: unknown): value is Progress => isObject(value) && Number.isFinite(value.done) && Number.isFinite(value.total) && (value.done as number) >= 0 && (value.total as number) >= 0;

export async function readFleetJob(wait: FleetJobWait, seams: WaitSeams): Promise<Reading> {
  const read = await attempt(() => seams.fleetJobStatus(wait.id));
  if ("error" in read) return unreadable(wait, whyOf(read.error));
  const job = jobFactsOf(read.value);
  if (job === null) return unreadable(wait, "the job service's status is not JSON with a state");
  return jobReading(wait, job);
}

function jobReading(wait: FleetJobWait, job: JobFacts): Reading {
  switch (job.state) {
    case "done": { return { wait, status: "finished", job }; }
    case "failed":
    case "cancelled":
    case "canceled": { return { wait, status: "failed", job: { ...job, reason: job.reason ?? `the job was ${job.state}` } }; }
    case "queued":
    case "running": { return { wait, status: "pending", job }; }
    default: { return unreadable(wait, `the job service gave a state this board does not know: ${job.state}`); }
  }
}

/**
 * The job service's status, read as far as it is understood: fields it does not know are ignored. Null when the text is not a status with a state.
 * @param text what the client printed
 */
function jobFactsOf(text: string): JobFacts | null {
  const answer = parsedStatus(text);
  if (!isObject(answer)) return null;
  const state = textOf(answer.state);
  if (state === null) return null;
  const finish = typeof answer.estimatedFinish === "string" ? Date.parse(answer.estimatedFinish) : NaN;
  return { state, reason: textOf(answer.reason), results: textOf(answer.results) ?? textOf(answer.resultsPath), progress: progressOf(answer), estimatedFinish: Number.isFinite(finish) ? finish : null };
}

/**
 * A job's progress: `{ done, total }`, or the sum of per-box `{ done, total }` given as a list or as an object by box name. Null when the answer holds neither.
 * @param answer the job service's parsed status
 */
function progressOf(answer: Record<string, unknown>): Progress | null {
  for (const field of [answer.progress, answer.boxes]) {
    const progress = progressOfField(field);
    if (progress !== null) return progress;
  }
  return null;
}

/**
 * One field of the status as a job's progress: a count, or the sum of a list or object of counts. Null when the field is neither.
 * @param field the field as the status holds it
 */
function progressOfField(field: unknown): Progress | null {
  if (isCount(field)) return { done: field.done, total: field.total };
  const parts = Array.isArray(field) ? field : (isObject(field) ? Object.values(field) : []);
  return parts.length > 0 && parts.every(isCount) ? { done: parts.reduce((sum, part) => sum + part.done, 0), total: parts.reduce((sum, part) => sum + part.total, 0) } : null;
}
