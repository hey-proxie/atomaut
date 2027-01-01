/** The annotations of failed runs: a few are read per run of the watcher, and kept by run id so none is read twice. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { JobAnswer } from "../answers.types.ts";
import { annotationMessage, answerOf, isJobsAnswer } from "../stall.ts";
import { asArray } from "./as-array.ts";
import type { AnnotationCache, RunAnnotations, RunAnnotationsQuery, RunRef } from "./run-annotations.types.ts";

/** Failed runs whose annotations one run of the watcher will read: each costs a jobs call and one per failed job, so a backlog drains over runs. */
export const ANNOTATION_READS_PER_RUN = 6;

/** A run that ended at its first failure (HEY-680) concludes `cancelled` and holds a failed job. */
const ANNOTATED_CONCLUSIONS = new Set(["failure", "cancelled"]);

const ANNOTATIONS_FILE = "ci-annotations.json";

export async function readRunAnnotations({ github, repo, runs, stateDir }: RunAnnotationsQuery): Promise<RunAnnotations> {
  const store = jsonStore(join(stateDir, ANNOTATIONS_FILE));
  const known = store.read();
  const unread = runs.filter((run) => ANNOTATED_CONCLUSIONS.has(String(run.conclusion)) && known[String(run.id)] === undefined);
  try {
    for (const run of unread.slice(0, ANNOTATION_READS_PER_RUN)) known[String(run.id)] = await annotationsOf({ github, repo, run });
    return { known, unreadCount: unread.length };
  } finally {
    store.write(Object.fromEntries(runs.filter((run) => known[String(run.id)] !== undefined).map((run) => [String(run.id), known[String(run.id)]])));
  }
}

/**
 * The messages of one failed run's annotations: its failed jobs, then each job's annotations. A permission refusal is written on the job.
 * @param options the GitHub reads, the repository and the run
 * @param options.github the GitHub reads
 * @param options.repo the repository the run is in
 * @param options.run the failed run
 */
async function annotationsOf({ github, repo, run }: RunRef): Promise<string[]> {
  const body = await github.api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
  const messages: string[] = [];
  const failedJobs = jobsOf(body).filter((candidate) => candidate.conclusion === "failure");
  for (const job of failedJobs) {
    const notes = asArray(await github.api(`repos/${repo}/check-runs/${job.id}/annotations?per_page=100`), "annotations").map(annotationMessage);
    messages.push(...notes);
  }
  return messages;
}

/**
 * A small JSON file of `{ key: value }`. A missing file is empty (the first run). What it holds is a cache, so the cost of losing it is a re-read.
 * @param path the cache file
 */
function jsonStore(path: string) {
  return {
    read(): AnnotationCache {
      const text = textIfPresent(path);
      if (text === undefined) return {};
      const parsed = JSON.parse(text);
      return isAnnotationCache(parsed) ? parsed : {};
    },
    write(value: AnnotationCache) { replaceFile(path, `${JSON.stringify(value)}\n`); },
  };
}

const isAnnotationCache = (value: unknown): value is AnnotationCache => value !== null && typeof value === "object" && !Array.isArray(value);

function textIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Atomic: a reader never sees half a file, and a crash leaves the old one.
 * @param path the file to replace
 * @param text the new contents
 */
function replaceFile(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, path);
}

function jobsOf(body: unknown): JobAnswer[] {
  const jobs: unknown = answerOf(body, isJobsAnswer).jobs;
  return asArray(jobs, "jobs").map((job) => answerOf(job, isJobAnswer));
}

const isJobAnswer = (value: unknown): value is JobAnswer => value !== null && value !== undefined;
