/**
 * `atomaut break-check` (HEY-439, HEY-489): small faults one at a time, in copies of the checkout, and a table of the faults no test noticed. The faults are made from the lines the branch changes, or are the
 * worker's own (`--faults`); the tests are those the checkout's selector names, or the command after `--`. It exits 0 whatever it finds, because it blocks nothing: 2 is for wrong arguments, a wrong faults
 * file, no merge base, or no selector and no command; 3 for a command that fails or runs no test with no fault, so that no fault was tried; 130 for a signal.
 */
import { writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";

import { attemptAsync, messageOf } from "../lib/attempt.ts";
import { isInsideBudget } from "../suite-slots/leased-start.ts";
import type { SlotRelease } from "../suite-slots/suite-slot-hold.types.ts";
import { holdSuiteSlot } from "../suite-slots/suite-slot-hold-program.ts";
import { liveDependencies } from "../ticket-mode/jobserver/live-dependencies.ts";
import { removeStale } from "./copies/copies.ts";
import { foundOf } from "./faults/found.ts";
import { mergeBaseOf } from "./faults/listing.ts";
import { gitIn } from "./git.ts";
import { slotOf } from "./host-share/give-way-board.ts";
import { keptEnvironment } from "./host-share/kept-cores.ts";
import { jobsFor, MARKER_ENV, underBudget } from "./host-share/share.ts";
import { settledReport, trialsOf } from "./in-copies.ts";
import { settledBefore } from "./in-copies/settled.ts";
import type { Tried } from "./index.types.ts";
import type { Asked, BreakCheckDependencies, Changed, Checkout, Found, Options, Plan, SlotWork } from "./index/command.types.ts";
import { canSandbox } from "./one-run/isolation.ts";
import { isOwnForm, optionsOf } from "./options.ts";
import { reportOf } from "./table.ts";

const USAGE = "usage: atomaut break-check [--base <ref>] [--selector <file>] [--faults <file.json>] [--report <NAME>] [--link <path>] [--fresh] [--minutes <n>] [--memory <size>] [-- <test command>]";
const WRONG_EXIT = 2;
const WAIT_MS = 180_000;
/** The most runs at once of the selector's test files. */
const MOST_SELECTOR_JOBS = 4;

/** Run `break-check` with `argv`, the arguments after its name, over `dependencies`, and answer its exit code. */
export async function breakCheck(argv: readonly string[], dependencies: BreakCheckDependencies = live()): Promise<number> {
  const options = optionsOf(argv);
  if (typeof options === "string") return wrong(dependencies, `${options}\n${USAGE}`);
  const checkout = await attemptAsync(() => checkoutOf(dependencies.cwd, options));
  if (!checkout.ok) return wrong(dependencies, `no merge base with ${options.base}: ${messageOf(checkout.error)}. Pass --base <ref>.`);
  return checkChanged(dependencies, { ...checkout.value, options }, argv);
}

function live(): BreakCheckDependencies {
  const { canScope, cgroup, systemctl } = liveDependencies();
  return { cwd: process.cwd(), environment: process.env, print: toStdout, complain: toStderr, canScope, cgroup, control: { systemctl }, canSandbox };
}

const toStdout = (text: string): void => void process.stdout.write(`${text}\n`);
const toStderr = (text: string): void => void process.stderr.write(`${text}\n`);

function wrong(dependencies: BreakCheckDependencies, why: string): number {
  dependencies.complain(`break-check: ${why}`);
  return WRONG_EXIT;
}

/** The checkout `cwd` is in, and the commit its change since `base` is measured from: none is needed for the worker's own faults, which `faultsFile` names. */
async function checkoutOf(cwd: string, { base, faultsFile }: Options): Promise<Checkout> {
  const top = await gitIn(cwd, ["rev-parse", "--show-toplevel"]);
  const root = top.trim();
  return { root, since: faultsFile === null ? await mergeBaseOf(root, base) : "" };
}

/** Find the faults to try in `checkout`, and try over `dependencies` those no earlier run settled; `argv` is what a new start is given. */
async function checkChanged(dependencies: BreakCheckDependencies, checkout: Changed, argv: readonly string[]): Promise<number> {
  const found = await foundOf(dependencies, checkout);
  if (typeof found === "string") return wrong(dependencies, found);
  if (found.faults.length === 0) return sayNothing(dependencies, found);
  await removeStale(dependencies.control);
  const before = await settledEarlier(dependencies, found);
  if (before.length < found.faults.length) return takeShare(dependencies, { found, before }, argv);
  dependencies.print(settledReport(found, before));
  return 0;
}

/** What an earlier run settled of `found`, which only a form with a journal has; `dependencies` says where its state is. */
const settledEarlier = async (dependencies: BreakCheckDependencies, found: Found): Promise<Tried[]> =>
  (isOwnForm(found.options) && !found.options.isFresh ? settledBefore(dependencies, found) : []);

function sayNothing(dependencies: BreakCheckDependencies, { options, notes }: Found): number {
  const where = options.faultsFile === null ? `in what changed since ${options.base}` : `in ${options.faultsFile}`;
  dependencies.print([...notes, `break-check: no fault to try ${where}, so nothing was run.`].join("\n"));
  return 0;
}

/** The most runs at once that are asked for, with `left` faults still to try, by the form `options` ask for, on as many `cores` as the dependencies say there are. */
const mostJobs = ({ cores = availableParallelism }: BreakCheckDependencies, options: Options, left: number): number =>
  (isOwnForm(options) ? Math.max(1, Math.min(left, cores())) : MOST_SELECTOR_JOBS);

/** Take a share of the host for what was `asked`: from the `budget run` this is in, which `dependencies` tells, or by starting again with `argv` under one. */
async function takeShare(dependencies: BreakCheckDependencies, asked: Asked, argv: readonly string[]): Promise<number> {
  const { found, before } = asked;
  const { memoryBytes } = found.options;
  const most = mostJobs(dependencies, found.options, found.faults.length - before.length);
  if (isInsideBudget(dependencies.environment)) return insideShare(dependencies, asked, most);
  const granted = await underBudget(argv, { memoryBytes, most }, WAIT_MS);
  if (granted.kind === "ran") return granted.code;
  if (granted.kind === "busy") return sayBusy(dependencies, asked);
  dependencies.complain("break-check: atomaut budget gave no share, so one fault at a time");
  return withShare(dependencies, asked, 1);
}

/** Try the faults `asked` over `dependencies` on the share of the `budget run` this is in, at most `most` at once, once the board has been told that run keeps its cores (HEY-655). */
async function insideShare(dependencies: BreakCheckDependencies, asked: Asked, most: number): Promise<number> {
  const environment = await keptEnvironment(dependencies.environment, dependencies.askKept);
  return withShare({ ...dependencies, environment }, asked, jobsFor(environment, asked.found.options.memoryBytes, most));
}

/** With a share of the host of `jobs` runs, or with none to be had: take a suite slot, try the faults `asked` over `dependencies`, and give the slot up. */
async function withShare(dependencies: BreakCheckDependencies, asked: Asked, jobs: number): Promise<number> {
  const release = await slotWithin(dependencies.slotWaitMs ?? WAIT_MS);
  if (release === null) return sayBusy(dependencies, asked);
  const slot = slotOf(release);
  return releasingAfter(slot.release, () => tryInSlot(dependencies, asked, { jobs, slot }));
}

/** The exit code of `work`, after which the slot `release` gives up is free, however `work` ends. */
async function releasingAfter(release: SlotRelease, work: SlotWork): Promise<number> {
  try {
    return await work();
  } finally {
    await release();
  }
}

/** Try the faults `asked` over `dependencies`, `jobs` at a time, in the `slot` that is held. */
async function tryInSlot(dependencies: BreakCheckDependencies, asked: Asked, { jobs, slot }: Pick<Plan, "jobs" | "slot">): Promise<number> {
  const marker = dependencies.environment[MARKER_ENV];
  if (marker !== undefined) await writeFile(marker, "");
  const plan: Plan = { ...asked.found, jobs, slot, since: Date.now() };
  return trialsOf(dependencies, plan);
}

/** What gives up the suite slot taken within `waitMs`, or null when none was free in that time. The wait ends with it, so no slot is taken later. */
async function slotWithin(waitMs: number): Promise<SlotRelease | null> {
  const late = AbortSignal.timeout(waitMs);
  const held = await attemptAsync(() => holdSuiteSlot({ label: "break-check", signal: late }));
  if (held.ok) return held.value;
  if (late.aborted) return null;
  throw held.error;
}

/** Say through `dependencies` that every fault of `found` that is not among those settled `before` is `not-run`, because the host gave no share or suite slot in time. */
function sayBusy(dependencies: BreakCheckDependencies, { found, before }: Asked): number {
  const settled = new Map(before.map((each) => [each.fault, each]));
  const tried = found.faults.map((fault): Tried => settled.get(fault) ?? { fault, outcome: { kind: "not-run", why: "the host was busy" } });
  const problem = `the host was busy: it gave no share and suite slot within ${WAIT_MS / 60_000} minutes`;
  const results = { tried, alreadyFailing: [], problems: [problem], isEveryRow: found.options.faultsFile !== null, choice: found.choice };
  dependencies.print(reportOf(results, found.options.memoryBytes, found.notes));
  return 0;
}
