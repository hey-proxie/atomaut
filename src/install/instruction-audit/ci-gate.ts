/** Whether a command a CI job runs can stop a pull request: the job is needed by the required job, and nothing in the workflow lets its failure pass. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";

import { escapeRegExp } from "../../lib/text/escape-regexp.ts";
import type { Finding, RequiredCheck } from "./audit.types.ts";
import type { FoundSteps, Job, JobCommand, Step, Workflow } from "./ci-gate.types.ts";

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

const isIgnored = (step: Step, command: string): boolean => step["continue-on-error"] === true || new RegExp(String.raw`${escapeRegExp(command)}[^\n]*\|\|\s*(?:true|:)`, "v").test(step.run ?? "");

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
  const steps = stepsRunning(declared, command);
  if (steps.length === 0) return { state: "unverified", why: `no step of the job ${job} runs \`${command}\`` };
  const unrequired = unrequiredReason(workflow, requiredCheck.job, job);
  return unrequired === null ? stepFinding({ declared, steps, requiredCheck }, { job, command }) : { state: "advises", why: unrequired };
}

/**
 * What a needed job does with a failure of its steps that run the command.
 * @param found the job, those steps and the required check
 * @param found.declared the job as the workflow declares it
 * @param found.steps its steps that run the command
 * @param found.requiredCheck the workflow and job a pull request must pass
 * @param enforcer the job's name and the command
 * @param enforcer.job the job's name
 * @param enforcer.command the command
 */
function stepFinding({ declared, steps, requiredCheck }: FoundSteps, { job, command }: JobCommand): Finding {
  const blocking = steps.filter((step) => !isIgnored(step, command));
  if (declared["continue-on-error"] === true || blocking.length === 0) return { state: "advises", why: `the job ${job} passes when \`${command}\` fails` };
  const condition = declared.if ?? blocking[0].if;
  const runs = `CI job ${job} (${requiredCheck.workflow}), needed by ${requiredCheck.job}`;
  return { state: "blocks", cites: `\`${command}\``, runs, ...(condition !== undefined && { limit: `runs only when: ${condition}` }) };
}

/**
 * Why a red `name` job does not turn the required job red, or null when it does. A required job that runs whatever its needs did has to read their results itself.
 * @param workflow the parsed workflow
 * @param required the required job's name
 * @param name the job's name
 */
function unrequiredReason(workflow: Workflow, required: string, name: string): string | null {
  if (name === required) return null;
  const gate = workflow.jobs?.[required];
  if (![gate?.needs ?? []].flat().includes(name)) return `the job ${name} is not needed by ${required}`;
  const isRunsAnyway = /always\(\)|cancelled\(\)|failure\(\)/v.test(String(gate?.if ?? ""));
  const script = JSON.stringify(gate?.steps ?? []);
  const readsResult = script.includes(`needs.${name}.result`) || script.includes("needs.*.result");
  return isRunsAnyway && !readsResult ? `${required} runs whatever ${name} did and does not read its result` : null;
}

/**
 * The steps of `job` whose script runs `command` as whole words.
 * @param job a job of the workflow
 * @param command the command, such as `pnpm run lint`
 */
export function stepsRunning(job: Job, command: string): Step[] {
  const whole = new RegExp(String.raw`(?<![\w:.\-])${escapeRegExp(command)}(?![\w:.\-])`, "v");
  return (job.steps ?? []).filter((step) => typeof step.run === "string" && whole.test(step.run));
}
