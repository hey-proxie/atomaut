/** What onboard does once the host file is written: the repairs, the services, the `atomaut` command, doctor's checks and what to run next. */

import { join } from "node:path";

import { hasTicketOnlyShape } from "../../../ticket-mode/settings/ticket-only-shape.ts";
import { report } from "../../doctor/report.ts";
import type { Check } from "../../doctor/rows/check-row.types.ts";
import type { FinishOnboardInput } from "../../onboard.types.ts";
import { shimTextFor, writeLauncher } from "../../shell-command/launcher.ts";
import type { ShellContext } from "../../shell-command/shell-command.types.ts";
import { shellContext } from "../../shell-command/shell-command/context.ts";
import { COMMAND_CHECK_NAME } from "../../shell-command/shell-command/verdict.ts";
import { checkCommand, fixDependenciesFor } from "../../shell-command/shell-command-cli-program.ts";
import { currentLink } from "../../tool-copy/tool-versions.ts";
import { offerGuidance } from "../guidance-offer.ts";
import { refuseWithoutHerdr } from "../herdr-setup.ts";
import { inHome } from "../home-paths.ts";
import type { OnboardOutput } from "../onboard-output.types.ts";
import { consentOf, offerRepairs } from "../repair-offers.ts";
import type { Session } from "../run-inputs.types.ts";
import { onboardServices, sayServices } from "../service-starts.ts";
import type { ServiceOutcome } from "../service-starts.types.ts";

/**
 * What onboard does once the host file holds `host`: what doctor offers to create, the guidance interview it offers, the services `options` and `terminal` call for, the `atomaut` command, doctor's checks, and the ending, all through `deps`:
 * whether this machine is set up, and what to run next. WHAT IS CREATED IS CREATED BEFORE ANY SERVICE STARTS: it may be written to the host file, which a board reads only as it starts, and a board
 * restarted here would be checked while it came up.
 * herdr can be removed since the first step, and the services all need it, so none is started without it.
 * @param ending what the ending reads
 * @param ending.options the command's options
 * @param ending.terminal whether the web terminal is set up
 * @param ending.host the host file as onboard has written it
 * @param ending.isFirstSetUp whether there was no host file before this run
 * @param dependencies the session's dependencies
 */
export async function finishOnboard({ options, terminal, host, isFirstSetUp }: FinishOnboardInput, dependencies: Session) {
  if (options.start && dependencies.which("herdr") === null) refuseWithoutHerdr("`herdr` is no longer on PATH", "after the host file was written and before any service was started", dependencies);
  let isAskingStopped = false;
  await offerRepairs(await dependencies.diagnose(), consentOf(options, dependencies, () => { isAskingStopped = true; }), dependencies);
  if (!isAskingStopped) await offerGuidance({ clones: host.clones as Record<string, string>, profile: options.profile, isFirstSetUp }, dependencies);
  const services = options.start ? await dependencies.startServices(onboardServices({ terminal, autoUpdate: options.autoUpdate })) : [];
  sayServices(services, dependencies.say);
  if (options.start) sayListener(dependencies);
  const commandProblem = await isCommandSetUp(host, dependencies);
  sayChecks(await dependencies.diagnose(), dependencies.say, new Set(commandProblem ? [COMMAND_CHECK_NAME] : []));
  sayEnding(services, dependencies);
}

/**
 * Unloads the listener where no messaging is set (HEY-374), after the services have started, and says what it did.
 * @param dependencies the session whose listener is unloaded and said
 */
function sayListener(dependencies: Session): void {
  const { said, failed } = dependencies.keepListener();
  for (const line of said) dependencies.say.note(line);
  for (const line of failed) dependencies.say.warning("the voice listener could not be unloaded", line);
}

/**
 * Says whether this machine is set up, by the failures said so far, and what to run next, with the board's address from `services`.
 * @param services the services started, with the board's address
 * @param dependencies the session whose failures are said
 */
function sayEnding(services: readonly ServiceOutcome[], dependencies: Session): void {
  const problems = dependencies.say.failures();
  dependencies.say.note("");
  if (problems === 0) dependencies.say.succeeded("atomaut is set up on this machine.");
  else dependencies.say.incomplete(`atomaut is not fully set up: ${problems === 1 ? "1 step above needs" : `${problems} steps above need`} fixing.`);
  sayNext(services.find(({ name }) => name === "ui")?.address ?? null, dependencies.say);
}

/**
 * Says each doctor check that failed (doctor's own rule: a check passes when `ok`), as a ✗ line with its fix. The whole report is for `--verbose`.
 * A warning row passes and is still drawn, since it does not count against the machine.
 * @param checks the doctor's checks, each failed one said with its fix
 * @param say where the check lines are said
 * @param said the names of checks a step already said, and counted (`isCommandSetUp` says `atomaut command`): a failing row of one points at that line and is not counted twice
 */
function sayChecks(checks: readonly Check[], say: OnboardOutput, said: ReadonlySet<string>): void {
  const failedChecks = checks.filter(({ ok }) => !ok);
  for (const check of failedChecks) {
    if (said.has(check.name)) say.failedAbove(`${check.name}: ${check.detail}`);
    else say.failed(`${check.name}: ${check.detail}`, check.fix ?? "");
  }
  const warnedChecks = checks.filter(({ ok, warning }) => ok && warning === true);
  for (const check of warnedChecks) say.warning(`${check.name}: ${check.detail}`, check.fix ?? "");
  say.detail(report(checks));
}

const row = (command: string, words: string): string => `  ${command.padEnd(22)}${words}`;

/**
 * The commands to run next, aligned as install.sh's `Next:` block is.
 * @param board the board's address, or null when it is not served
 * @param say where the commands are said
 */
function sayNext(board: string | null, say: OnboardOutput): void {
  say.note("\nNext:");
  if (board !== null) say.note(row("open the board", board));
  say.note(row("atomaut ticket:pair", "pair a browser with the board (add --terminal for the worker terminal)"));
  say.note(row("atomaut doctor", "check everything works"));
}

/**
 * The `atomaut` command (A11-285): on a ticket-only host (`hasTicketOnlyShape`), the shim that always runs `<tool>/current` is written when there is none; then the same check and fix `install.sh` ends with
 * runs, and says what it replaced and where the backup is. An org host's launcher belongs to `host:install`, so it is not written here. Nothing is done where there is no installed tool: the shim would
 * run nothing. A person at a terminal is asked before a definition is replaced; unattended, it is replaced and said.
 * @param host the host file as an object
 * @param dependencies the session's dependencies
 * @returns whether the shell's `atomaut` still runs another copy, said as a ✗ here
 */
async function isCommandSetUp(host: Readonly<Record<string, unknown>>, dependencies: Session): Promise<boolean> {
  const context = shellContext(dependencies.env, dependencies.home, JSON.stringify(host));
  if (!dependencies.exists(join(currentLink(context.tool), "src", "bin.ts"))) return false;
  if (hasTicketOnlyShape(host)) installShim(context, dependencies);
  const confirm = () => dependencies.prompts.confirm({ message: "Replace it with the installed command? A backup is kept.", initial: true });
  const outcome = await checkCommand({ fix: true, ask: dependencies.interactive }, { shell: dependencies.shell, context, fix: fixDependenciesFor(context, dependencies.env, dependencies.now), confirm });
  for (const line of outcome.fixed) dependencies.say.done(`atomaut command: ${line}`);
  if (outcome.after.ok) return false;
  dependencies.say.failed(`${outcome.after.name}: ${outcome.after.detail}${outcome.refused === null ? "" : ` (${outcome.refused})`}`, outcome.after.fix ?? "");
  return true;
}

/**
 * Writes the shim into `binDir` when there is none there, and says so.
 * @param context the shell's context
 * @param context.binDir the folder the atomaut command goes in
 * @param context.tool the install's tool folder
 * @param dependencies the session's dependencies
 */
function installShim({ binDir, tool }: ShellContext, dependencies: Session): void {
  const shim = join(binDir, "atomaut");
  if (dependencies.exists(shim)) return;
  writeLauncher(shim, shimTextFor(tool));
  dependencies.say.done("The atomaut command installed", inHome(shim, dependencies.home));
}
