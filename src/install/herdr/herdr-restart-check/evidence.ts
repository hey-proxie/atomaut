/** What the check judges of an observation, and the files it writes into its directory. */
import { join } from "node:path";

import { resumeLine } from "../../../ticket-mode/board-view/run-reason/worker-words.ts";
import { RESUME_PROMPT } from "../../../ticket-mode/pool-resume/resume-prompt.ts";
import { replaceFile } from "../../shell-command/directory-command.ts";
import { CheckFailedError } from "../herdr-restart-scratch.ts";
import type { ScratchResult } from "../herdr-scratch.types.ts";
import { COMMAND } from "./command-words.ts";
import type { JudgedRun, Judgement } from "./evidence.types.ts";
import type { Observation, RunState } from "./observation.types.ts";
import type { ServeReport } from "./serve-report.types.ts";

/** What ended the check `error` tells of, written into `directory`. Anything else that was thrown is thrown on, and said once the unit is stopped. */
export function failedCheck(directory: string, error: unknown): ScratchResult {
  if (!(error instanceof CheckFailedError)) throw error;
  replaceFile(join(directory, "summary.txt"), `resume result: failed: ${error.message}\n`);
  return { code: 1, out: directory, err: `${COMMAND}: ${error.message}` };
}

/** Writes the evidence of `observation` and the `serve` report into `directory`, and says whether the pass resumed both runs. */
export function report(directory: string, observation: Observation, serve: ServeReport): ScratchResult {
  const { summary, missing } = judge(observation, serve);
  writeEvidence(directory, observation, summary);
  const out = `${summary}\n${directory}`;
  return missing.length === 0 ? { code: 0, out } : { code: 1, out, err: `${COMMAND}: ${missing.join(", ")}` };
}

/** What the summary says of `observation` and the `serve` report, and what is missing of the resume. */
function judge(observation: Observation, serve: ServeReport): Judgement {
  const { herdrStartedAt, runs, log } = observation;
  const isRestart = herdrStartedAt.before !== herdrStartedAt.after;
  const judged = Object.entries(runs).map(([key, { after }]) => judgedRun(key, after, log));
  const missing = [...(isRestart ? [] : ["the pass saw no herdr restart"]), ...judged.flatMap((run) => run.missing)];
  const read = `restart read: ${isRestart ? "herdr" : "none"} (herdr's start on record: ${herdrStartedAt.before} before, ${herdrStartedAt.after} after)`;
  const result = `resume result: ${missing.length === 0 ? "passed" : `failed: ${missing.join(", ")}`}`;
  return { summary: [read, ...judged.map((run) => run.line), serve.line, result].join("\n"), missing };
}

/** What the summary says of the run of `key` as it is `after` the pass, with the pass's `log`, and what it lacks. */
function judgedRun(key: string, after: RunState, log: readonly string[]): JudgedRun {
  const found = [
    ["the resume prompt sent once", after.prompts.length === 1 && after.prompts[0] === RESUME_PROMPT],
    ["the card line", resumeLine(after.entry)?.startsWith("Resumed after a restart at ") === true],
    ["one log line", log.filter((line) => line.includes(`${key} was sent the resume prompt after a restart`)).length === 1],
  ] as const;
  return {
    line: `${key}: ${found.map(([name, held]) => `${name}: ${held ? "yes" : "no"}`).join("; ")}`,
    missing: found.filter(([, held]) => !held).map(([name]) => `${key} lacks ${name}`),
  };
}

/** Writes each run's states, its card line, the log and the `summary` of `observation` into `directory`. */
function writeEvidence(directory: string, observation: Observation, summary: string): void {
  const { runs, log } = observation;
  const cards = Object.entries(runs).map(([key, { after }]) => `${key}: ${resumeLine(after.entry) ?? "no card line"}\n`);
  replaceFile(join(directory, "runs.json"), `${JSON.stringify(runs, null, 2)}\n`);
  replaceFile(join(directory, "cards.txt"), cards.join(""));
  replaceFile(join(directory, "log.txt"), log.map((line) => `${line}\n`).join(""));
  replaceFile(join(directory, "summary.txt"), `${summary}\n`);
}
