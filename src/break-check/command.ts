/**
 * `atomaut break-check [--base <ref>] [--selector <file>] [--minutes <n>] [--memory <size>]` (HEY-439): for each line the branch adds or changes, small faults one at a time, against the tests that reach the
 * file, and a table of the faults no test noticed. It exits 0 whatever it finds, because it blocks nothing: 2 is for wrong arguments, no merge base or no selector.
 */
import { access, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { attemptAsync, messageOf } from "../lib/attempt.ts";
import { holdSuiteSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { liveDependencies } from "../ticket-mode/jobserver/budget-host.ts";
import { removeStale } from "./copies.ts";
import { gitIn } from "./git.ts";
import { trialsOf } from "./in-copies.ts";
import type { BreakCheckDependencies, Changed, Checkout, Fault, Found, Options, Plan } from "./index.types.ts";
import { canSandbox } from "./isolation.ts";
import { listFaults, mergeBaseOf } from "./listing.ts";
import { optionsOf } from "./options.ts";
import { isInsideBudget, jobsFor, MARKER_ENV, underBudget } from "./share.ts";
import { reportOf } from "./table.ts";

const USAGE = "usage: atomaut break-check [--base <ref>] [--selector <file>] [--minutes <n>] [--memory <size>]";
const WRONG_EXIT = 2;
const WAIT_MS = 180_000;
const SELECTOR = "scripts/tests-reaching.ts";

/** Run `break-check` with `argv`, the arguments after its name, over `dependencies`, and answer its exit code. */
export async function breakCheck(argv: readonly string[], dependencies: BreakCheckDependencies = live()): Promise<number> {
  const options = optionsOf(argv);
  if (typeof options === "string") return wrong(dependencies, `${options}\n${USAGE}`);
  const checkout = await attemptAsync(() => checkoutOf(dependencies.cwd, options));
  if (!checkout.ok) return wrong(dependencies, `no merge base with ${options.base}: ${messageOf(checkout.error)}. Pass --base <ref>.`);
  return checkChanged(dependencies, { ...checkout.value, options }, argv);
}

function live(): BreakCheckDependencies {
  const { canScope, systemctl } = liveDependencies();
  return { cwd: process.cwd(), environment: process.env, print: toStdout, complain: toStderr, canScope, control: { systemctl }, canSandbox };
}

const toStdout = (text: string): void => void process.stdout.write(`${text}\n`);
const toStderr = (text: string): void => void process.stderr.write(`${text}\n`);

function wrong(dependencies: BreakCheckDependencies, why: string): number {
  dependencies.complain(`break-check: ${why}`);
  return WRONG_EXIT;
}

/** The checkout `cwd` is in, and the commit its change since `base` is measured from. */
async function checkoutOf(cwd: string, { base }: Options): Promise<Checkout> {
  const top = await gitIn(cwd, ["rev-parse", "--show-toplevel"]);
  const root = top.trim();
  return { root, since: await mergeBaseOf(root, base) };
}

/** List the faults of the change in `checkout`, and try them over `dependencies` when there are any; `argv` is what a new start is given. */
async function checkChanged(dependencies: BreakCheckDependencies, checkout: Changed, argv: readonly string[]): Promise<number> {
  const { root, since, options } = checkout;
  const faults = await listFaults(root, since);
  if (faults.length === 0) return sayNothing(dependencies, options.base);
  const selector = options.selector === null ? resolve(root, SELECTOR) : resolve(dependencies.cwd, options.selector);
  const isThere = await attemptAsync(() => access(selector));
  if (!isThere.ok) return wrong(dependencies, `${selector} is missing: this repository does not say which tests reach a file`);
  await removeStale(dependencies.control);
  return takeShare(dependencies, { root, selector, options, faults }, argv);
}

function sayNothing(dependencies: BreakCheckDependencies, base: string): number {
  dependencies.print(`break-check: no fault to try in what changed since ${base}, so nothing was run.`);
  return 0;
}

/** Take a share of the host for what was `found`: from the `budget run` this is in, which `dependencies` tells, or by starting again with `argv` under one. */
async function takeShare(dependencies: BreakCheckDependencies, found: Found, argv: readonly string[]): Promise<number> {
  const { memoryBytes } = found.options;
  if (isInsideBudget(dependencies.environment)) return withShare(dependencies, { ...found, jobs: jobsFor(dependencies.environment, memoryBytes) });
  const granted = await underBudget(argv, memoryBytes, WAIT_MS);
  if (granted.kind === "ran") return granted.code;
  if (granted.kind === "busy") return sayBusy(dependencies, found.faults, memoryBytes);
  dependencies.complain("break-check: atomaut budget gave no share, so one fault at a time");
  return withShare(dependencies, { ...found, jobs: 1 });
}

/** With a share of the host, or with none to be had: take a suite slot and try the faults of `plan` over `dependencies`. */
async function withShare(dependencies: BreakCheckDependencies, plan: Omit<Plan, "since">): Promise<number> {
  if (!(await isSlotTaken(WAIT_MS))) return sayBusy(dependencies, plan.faults, plan.options.memoryBytes);
  const marker = dependencies.environment[MARKER_ENV];
  if (marker !== undefined) await writeFile(marker, "");
  return trialsOf(dependencies, { ...plan, since: Date.now() });
}

/** Whether a suite slot was taken within `waitMs`. */
async function isSlotTaken(waitMs: number): Promise<boolean> {
  const late = new AbortController();
  const isHeld = await Promise.race([heldSlot(), sleep(waitMs, false, { signal: late.signal })]);
  late.abort();
  return isHeld;
}

async function heldSlot(): Promise<boolean> {
  await holdSuiteSlot({ label: "break-check" });
  return true;
}

/** Say through `dependencies` that every one of `faults` is `not-run`, because the host gave no share or suite slot in time; `memoryBytes` is the limit of one run. */
function sayBusy(dependencies: BreakCheckDependencies, faults: readonly Fault[], memoryBytes: number): number {
  const tried = faults.map((fault) => ({ fault, outcome: { kind: "not-run", why: "the host was busy" } as const }));
  dependencies.print(reportOf({ tried, alreadyFailing: [], problems: [`the host was busy: it gave no share and suite slot within ${WAIT_MS / 60_000} minutes`] }, memoryBytes, []));
  return 0;
}
