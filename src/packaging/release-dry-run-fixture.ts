/** Test support: `ci.yml`'s `release-dry-run` job and `release.yml`'s call, as the structure tests and the behaviour tests both read them. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

export interface Step { id?: string; name?: string; if?: string; uses?: string; run?: string; with?: Record<string, unknown> }
export interface Job { permissions?: Record<string, string> | string; env?: Record<string, string>; needs?: string[] | string; steps?: Step[]; uses?: string; with?: Record<string, unknown> }
export interface Workflow { jobs: Record<string, Job> }

export const REPO = fileURLToPath(new URL("../../", import.meta.url));
export const CI = parse(readFileSync(`${REPO}.github/workflows/ci.yml`, "utf8")) as Workflow;
export const RELEASE = parse(readFileSync(`${REPO}.github/workflows/release.yml`, "utf8")) as Workflow;

export const JOB = "release-dry-run";
export const TOUCHED = "steps.touched.outputs.touched == 'true'";
/** The only actions the job may use: it reads a checkout, installs pnpm and Node, and writes nothing. */
export const ALLOWED_ACTIONS = ["actions/checkout@", "pnpm/action-setup@", "actions/setup-node@"];

export const jobOf = (w: Workflow): Job => w.jobs[JOB] ?? { steps: [] };
export const stepsOf = (w: Workflow): Step[] => jobOf(w).steps ?? [];
export const stepNamed = (w: Workflow, prefix: string): Step => stepsOf(w).find((s) => (s.name ?? "").startsWith(prefix)) ?? {};
/**
 * The job's `touched` step. Only the root `package.json` counts, so a fixture's manifest beside a test does not, and neither does a path that merely begins with the name.
 * @param w the parsed ci.yml, or a copy of it with one thing broken
 */
export const touchedStep = (w: Workflow): Step => stepsOf(w).find((s) => s.id === "touched") ?? {};
export const versionStep = (w: Workflow): Step => stepNamed(w, "The release's version step");
export const consumerStep = (w: Workflow): Step => stepNamed(w, "The consumer's install");
/** The release call's inputs: `release.yml`'s one job that `uses:` the shared workflow. */
export const releaseCall = (): Record<string, unknown> => Object.values(RELEASE.jobs).find((j) => j.uses !== undefined)?.with ?? {};
