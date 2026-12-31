/** Whether a command a CI job runs can stop a pull request: the job is needed by the required job, and nothing in the workflow lets its failure pass. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";

import { escapeRegExp } from "../../lib/text/escape-regexp.ts";
import type { Finding, RequiredCheck } from "./audit.types.ts";
import type { FoundJob, Job, JobCommand, Step, Workflow } from "./ci-gate.types.ts";

/**
 * The workflow that `requiredCheck` names, or null when it cannot be read.
 * @param root the repository's root
 * @param requiredCheck the workflow and job a pull request must pass
 */
export function readWorkflow(root: string, requiredCheck: RequiredCheck): Workflow | null {
  try {
    return parse(readFileSync(join(root, requiredCheck.workflow), "utf8")) as Workflow;
  } catch {
    return null;
  }
}

/** What may stand before a command at the start of a line and still have the line's exit code be the command's. */
const PREFIX = String.raw`^\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:xargs(?:\s+-\S+)*\s+)?(?:pnpm\s+exec\s+|node_modules/\.bin/)?`;
/** What after a command lets its failure pass: another command on the line, a pipe or a background job. A redirection such as `2>&1` does not. */
const SWALLOWS = /[\|;]|(?<![<>])&(?![>\d])/v;
const NEVER_ON_A_PULL_REQUEST = /^\s*(?:\$\{\{\s*)?(?:false|github\.event_name\s*==\s*'(?:push|schedule|workflow_dispatch)')\s*(?:\}\})?\s*$/v;

/**
 * What the CI job `job` does with a failure of `command`.
 * @param workflow the parsed workflow, or null when it could not be read
 * @param requiredCheck the workflow and job a pull request must pass
 * @param enforcer the job and the command it is said to run
 * @param enforcer.job the job's name
 * @param enforcer.command the command
 */
export function gateFinding(workflow: Workflow | null, requiredCheck: RequiredCheck, { job, command }: JobCommand): Finding {
  const declared = workflow?.jobs?.[job];
  if (workflow === null || declared === undefined) return { state: "unverified", why: `${requiredCheck.workflow} has no job ${job} that can be read` };
  const steps = (declared.steps ?? []).filter((step) => linesRunning(step, command).length > 0);
  if (steps.length === 0) return { state: "unverified", why: `no step of the job ${job} runs \`${command}\` at the start of a line` };
  const unstopped = unrequiredReason(workflow, requiredCheck.job, job) ?? untriggeredReason(workflow, requiredCheck) ?? ignoredReason({ declared, steps }, { job, command });
  return unstopped === null ? blockingFinding({ declared, steps }, requiredCheck, { job, command }) : { state: "advises", why: unstopped };
}

/**
 * The lines of the step's script that run `command`, each from the command on.
 * @param step a step of a job
 * @param command the command, such as `pnpm run lint`
 */
function linesRunning(step: Step, command: string): string[] {
  const running = new RegExp(String.raw`${PREFIX}${escapeRegExp(command)}(?![\w:.\-])(?<rest>.*)$`, "v");
  return (step.run ?? "").replaceAll("\\\n", " ").split("\n").flatMap((line) => running.exec(line)?.groups?.rest ?? []);
}

/**
 * Why a red `name` job does not turn the required job red, or null when it does. A required job that a failed need skips passes on the code host, so it has to run anyway and read the result itself.
 * @param workflow the parsed workflow
 * @param required the required job's name
 * @param name the job's name
 */
function unrequiredReason(workflow: Workflow, required: string, name: string): string | null {
  if (name === required) return null;
  const gate = workflow.jobs?.[required];
  if (![gate?.needs ?? []].flat().includes(name)) return `the job ${name} is not needed by ${required}`;
  if (!/always\(\)|!\s*cancelled\(\)/v.test(String(gate?.if ?? ""))) return `${required} is skipped when ${name} fails, and a skipped required check passes`;
  const script = JSON.stringify(gate?.steps ?? []);
  const isResultRead = script.includes(`needs.${name}.result`) || script.includes("needs.*.result");
  return isResultRead ? null : `${required} runs whatever ${name} did and does not read its result`;
}

function untriggeredReason({ on: triggers }: Workflow, { workflow }: RequiredCheck): string | null {
  const events = typeof triggers === "string" || Array.isArray(triggers) ? [triggers].flat() : Object.keys(triggers ?? {});
  return events.includes("pull_request") || events.includes("pull_request_target") ? null : `${workflow} does not run on a pull request`;
}

/**
 * Why a failure of the command passes the job, or null when none of its runs lets it. One run that does is enough, since the audit cannot tell which the entry means.
 * @param found the job and its steps that run the command
 * @param found.declared the job as the workflow declares it
 * @param found.steps its steps that run the command
 * @param enforcer the job's name and the command
 * @param enforcer.job the job's name
 * @param enforcer.command the command
 */
function ignoredReason({ declared, steps }: FoundJob, { job, command }: JobCommand): string | null {
  const isIgnored = (step: Step): boolean => isTolerated(step) || /\bset\s+\+e\b/v.test(step.run ?? "") || linesRunning(step, command).some((rest) => SWALLOWS.test(rest));
  if (isTolerated(declared) || steps.some(isIgnored)) return `the job ${job} can pass when \`${command}\` fails`;
  const isNeverRun = [declared, ...steps].some(({ if: condition = "" }) => NEVER_ON_A_PULL_REQUEST.test(String(condition)));
  return isNeverRun ? `\`${command}\` never runs on a pull request` : null;
}

const isTolerated = ({ "continue-on-error": tolerated }: Job | Step): boolean => tolerated !== undefined && tolerated !== false;

function blockingFinding({ declared, steps }: FoundJob, requiredCheck: RequiredCheck, { job, command }: JobCommand): Finding {
  const conditions = [declared.if, ...steps.map((step) => step.if)].filter((condition) => condition !== undefined);
  const runs = `CI job ${job} (${requiredCheck.workflow}), needed by ${requiredCheck.job}`;
  return { state: "blocks", cites: `\`${command}\``, runs, ...(conditions.length > 0 && { limit: `runs only when: ${[...new Set(conditions)].join(" and ")}` }) };
}
