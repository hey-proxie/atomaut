/**
 * One reviewer of a competition on a real host: what it reads, and the sandbox its evidence is checked in.
 */
import { isUtf8 } from "node:buffer";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

import type { CandidateName, ReviewAsk, Reviewed, Used } from "./competition.types.ts";
import { reviewBy } from "./review/review.ts";
import type { Facts, ReviewHost } from "./review/review.types.ts";
import type { StageRun, Start } from "./stage.types.ts";
import { outcomeOf } from "./stage-start.ts";

/** The most one command of a finding may run: a reviewer's command that hangs must not take the time of the rounds after it. */
const COMMAND_MS = 600_000;
/** A change can hold the path of the folder it was built in, which names its builder, even one of a work folder from before a restart. */
const BUILD_FOLDERS = ["builds/a", "builds/b"];
/** The most of one file of the ticket that a reviewer is given. */
const FILE_CHARACTERS = 100_000;

/**
 * Asks one reviewer of the stage under way.
 * @param run the stage
 * @param start the starting tree, which the commands of findings run on
 * @param ask the round, the reviewer, the candidates, its share and the earlier findings
 */
export function reviewCandidates(run: StageRun, start: Start, ask: ReviewAsk): Promise<Used<Reviewed>> {
  return reviewBy(hostOf(run, start, ask), ask);
}

/** What the reviewer of `round` and number `reviewer` is asked with, on the stage `run` from `start`: each of its programs starts in a folder of its own. */
function hostOf(run: StageRun, start: Start, { round, reviewer }: ReviewAsk): ReviewHost {
  const { request, stage, work, unbudgeted, deadline } = run;
  const reviewed = stage.reviewerOf(request.model, unbudgeted);
  const own = join(work, "reviews", `${round}-${reviewer}`);
  let programs = 0;
  const ask = (prompt: string, maxUsd: number) => reviewed({ folder: join(own, String(++programs)), prompt, maxUsd, timeoutMs: deadline() });
  const hide = [request.model, ...(stage.settings()?.models ?? []), work, request.folder, request.clone, ...BUILD_FOLDERS];
  return { ...factsOf(run, start, `${round}-${reviewer}`), ask, hide, random: Math.random, folder: request.folder };
}

/** What the evidence of the reviewer called `name` is checked against, on the stage `run` from `start`. Only a candidate that passed the check is reviewed. */
function factsOf(run: StageRun, start: Start, name: string): Facts {
  const patchOf = (candidate: CandidateName) => join(run.request.folder, `build-${candidate}.patch`);
  const within = { ...run, deadline: () => Math.min(run.deadline(), COMMAND_MS) };
  let commands = 0;
  return {
    task: taskOf(run),
    diffOf: (candidate) => readFileSync(patchOf(candidate), "utf8"),
    checksOf: () => ({ check: true }),
    runs: (candidate, command) => outcomeOf(within, { name: `${name}-${++commands}`, start, patch: candidate === null ? null : patchOf(candidate), isUnmarked: true }, command),
  };
}

/**
 * The ticket and its files, which name the plan, as a reviewer reads them and may quote them.
 * @param run the stage under way
 * @param run.request what is built
 * @param run.request.ticket the ticket
 * @param run.request.step the plan step built, or null
 * @param run.request.attachments the ticket's files
 */
function taskOf({ request: { ticket, step, attachments } }: StageRun): string {
  const files = attachments.map((path) => `File ${basename(path)}:\n${textOf(readFileSync(path))}`);
  const only = step === null ? [] : [`Each change does step ${step} of the plan, and only that step.`];
  return [ticket.title, ticket.description, ...only, ...files].join("\n\n");
}

/** A file of the ticket, its `bytes`, as text, cut to its limit. A screenshot or another binary file is no part of what can be read or quoted. */
function textOf(bytes: Buffer): string {
  const isText = isUtf8(bytes) && !bytes.includes(0);
  return isText ? bytes.toString("utf8").slice(0, FILE_CHARACTERS) : "(not a text file, left out)";
}
