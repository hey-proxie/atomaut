#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: onboard -- set this machine up to run atomaut: its host file, its repositories, its services and its conventions plugin, from a profile (`--profile`) and the secrets it asks for
import { homedir } from "node:os";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { parseArgs } from "node:util";
import type { ParseArgsConfig } from "node:util";
import { resolveProviders } from "../ticket-mode/providers/providers.ts";
import { hasTicketOnlyShape } from "../ticket-mode/settings/ticket-only-shape.ts";
import { chromiumProblems, hasMissingLibraries, PLAYWRIGHT_CLI } from "./programs/chromium.ts";
import { UPDATES_OFF_TEXT, updatesOffPath } from "./update/update-safety.ts";
import { defaultServiceDependencies, updateChannelPath } from "./service.ts";
import { hostFilePath, hostPointerPath } from "./paths.ts";
import type { Check } from "./doctor/rows/check-row.types.ts";
import { report } from "./doctor/report.ts";
import { onboardOutput } from "./onboard/onboard-output.ts";
import type { OnboardOutput } from "./onboard/onboard-output.types.ts";
import { shimTextFor, writeLauncher } from "./shell-command/launcher.ts";
import { checkCommand, fixDependenciesFor } from "./shell-command-cli.ts";
import { COMMAND_CHECK_NAME, shellContext } from "./shell-command/shell-command.ts";
import type { ShellContext } from "./shell-command/shell-command.types.ts";
import { currentLink } from "./tool-copy/tool-versions.ts";
import { houseNotes } from "./host/house-notes.ts";
import type { HouseNotes } from "./host/house-notes.types.ts";
import { askProfile, parseProfile, profilePathOf, ProfileRefusal, profileText, providerBlocksOf } from "./onboard/onboard-profile.ts";
import type { Profile, ProfileRepository } from "./onboard/onboard-profile.types.ts";
import type { ChromiumStep, FinishOnboardInput, HostFilesInput, SavedProfileInput, SettingsInput, SettingsResult, WrittenSettingsInput } from "./onboard.types.ts";
import { OnboardRefusal } from "./onboard/run-inputs.ts";
import type { OnboardDependencies, OnboardOptions, Session } from "./onboard/run-inputs.types.ts";
import { ensureHerdr, refuseWithoutHerdr, setUpHerdrIntegrations, isTerminalSetUp } from "./onboard/herdr-setup.ts";
import { machineDependencies } from "./onboard/machine-dependencies.ts";
import { onboardServices, sayServices } from "./onboard/service-starts.ts";
import type { ServiceOutcome } from "./onboard/service-starts.types.ts";
import { conventionSettings, conventionsSetup } from "./onboard/conventions-setup.ts";
import { consentOf, offerRepairs } from "./onboard/repair-offers.ts";
import { FORMAT_VERSION } from "./migration/host-format.ts";
import { currentHost, heldClones, readHostText, ticketsOf } from "./onboard/host-file.ts";
import { askRepositories, cloneOrganisationAnswer, clonesOf, pickedRepositories, parseRepository } from "./onboard/repository-clones.ts";
import { inHome } from "./onboard/home-paths.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { firstLine } from "./onboard/program-lines.ts";
import { runPluginSteps } from "./onboard/plugin-steps.ts";
import { blocksOf, fill, providersWith } from "./onboard/provider-blocks.ts";
import type { UpdateChannel } from "./service.ts";
export type { HerdrStepDependencies, OnboardDependencies, OnboardOptions } from "./onboard/run-inputs.types.ts";
export { OnboardRefusal } from "./onboard/run-inputs.ts";
export type { ServiceOutcome } from "./onboard/service-starts.types.ts";
export { onboardServices, startEach, startServices } from "./onboard/service-starts.ts";
export { herdrStep } from "./onboard/herdr-setup.ts";
export { whichOn } from "./onboard/machine-dependencies.ts";


/** The command line's flags. */
const FLAGS = {
  repo: { type: "string", multiple: true, default: [] }, "linear-keychain": { type: "string" }, "linear-key-file": { type: "string" },
  profile: { type: "string" }, "no-start": { type: "boolean", default: false }, "no-terminal": { type: "boolean", default: false },
  "no-auto-update": { type: "boolean", default: false }, "update-channel": { type: "string" }, verbose: { type: "boolean", default: false },
} satisfies ParseArgsConfig["options"];

async function onboardFromCommandLine(): Promise<void> {
  const options = commandOptions(process.argv.slice(2));
  const services = defaultServiceDependencies();
  await onboard(options, machineDependencies(homedir(), services));
}

function commandOptions(arguments_: string[]): OnboardOptions {
  const { values } = parseArgs({ args: arguments_, strict: true, options: FLAGS });
  const channel = values["update-channel"];
  // eslint-disable-next-line unicorn/prefer-includes-over-repeated-comparisons -- the comparisons narrow channel to UpdateChannel, which the return below needs; includes() would not
  if (channel !== undefined && channel !== "release" && channel !== "main") throw new OnboardRefusal(`--update-channel ${channel} is not release or main`);
  return {
    repos: values.repo, keychain: values["linear-keychain"], keyFile: values["linear-key-file"], profile: values.profile, start: !values["no-start"],
    terminal: !values["no-terminal"], autoUpdate: !values["no-auto-update"], updateChannel: channel, verbose: values.verbose,
  };
}

/**
 * Write the host file and the notes, install the conventions plugin, and start the services. @returns the host file's path
 * @param options the command's options
 * @param injected this machine's dependencies, or a test's
 */
export async function onboard(options: OnboardOptions, injected: OnboardDependencies): Promise<string> {
  const dependencies: Session = { ...injected, say: onboardOutput(injected.out, { verbose: options.verbose, color: injected.color }) };
  await ensureHerdr(dependencies);
  const hostFile = hostFilePath(dependencies.env, dependencies.home, (path) => readHostText(path, dependencies));
  const profile = options.profile === undefined ? null : await profileFor(options, heldClones(hostFile, dependencies), dependencies);
  const host = await currentHost(hostFile, dependencies);
  const clones = await clonesOf({ options, profile, host, deps: dependencies });
  const { next, terminal } = await settingsOf({ options, profile, host, clones }, dependencies);
  writeHostFiles({ hostFile, next, updateChannel: options.updateChannel, autoUpdate: options.autoUpdate }, dependencies);
  await finishOnboard({ options, terminal, host: next }, dependencies);
  return hostFile;
}

async function settingsOf({ options, profile, host, clones }: SettingsInput, dependencies: Session): Promise<SettingsResult> {
  const cloneOrganisation = await cloneOrganisationAnswer({ clones, profile, host }, dependencies);
  const tickets = ticketsOf(host);
  const existing = resolveProviders(host, dependencies.catalog()).blocks;
  const planned = profile === null ? null : providerBlocksOf(profile);
  const stepped = await runPluginSteps({ options, host, tickets, planned, answered: profile !== null, clones, existing }, dependencies);
  const terminal = options.terminal && await isTerminalSetUp(dependencies);
  setUpHerdrIntegrations(dependencies);
  const isCapture = isChromiumSetUp(dependencies);
  const { plugin, contract } = conventionsSetup(profile, dependencies);
  return { next: writtenSettings({ host, clones, cloneOrganisation, tickets, planned, terminal, stepped, capture: isCapture, profile, plugin, contract, notes: houseNotesOf(profile, tickets, dependencies) }), terminal };
}

function writtenSettings({ host, clones, cloneOrganisation, tickets, planned, terminal, stepped, capture, profile, plugin, contract, notes }: WrittenSettingsInput): Record<string, unknown> {
  const providers = providersWith(tickets, blocksOf({ planned, terminal }));
  for (const [block, set] of Object.entries(stepped)) if (Object.keys(set).length > 0) providers[block] = { ...fill(providers[block], {}), ...set };
  const { pluginKeys, prReview } = conventionSettings(profile, plugin, contract);
  return { ...formatOfNewFile(host), ...host, clones, tickets: fill({ ...tickets, providers }, { pick: planned?.pick, ...pluginKeys, prReview, ...notes?.keys, capture: capture || undefined, cloneOrganisation }) };
}

/** A `host` file onboard creates has this release's format number; an existing one keeps what it has, since only a migration raises it. */
const formatOfNewFile = (host: Readonly<Record<string, unknown>>): Record<string, unknown> => (Object.keys(host).length === 0 ? { formatVersion: FORMAT_VERSION } : {});

/**
 * What the house notes come to for `profile`: reads them for the tickets `tickets` holds, says the line they are ready on when there is one, and writes
 * every file a note asks for, returning the notes (`profile` has none gives null). `profile` is the profile, `tickets` the host's tickets and `dependencies`
 * the session's dependencies.
 * @param profile the profile whose notes are written, or null for none
 * @param tickets the host's tickets
 * @param dependencies the session's dependencies
 */
function houseNotesOf(profile: Profile | null, tickets: Record<string, unknown>, dependencies: Session): HouseNotes | null {
  const notes = profile === null ? null : houseNotes({ env: dependencies.env, home: dependencies.home, keys: tickets, exists: dependencies.exists, read: dependencies.readFile, profile: profile.notes });
  if (notes !== null && notes.lines.length > 0) dependencies.say.done("House notes ready", ...notes.lines);
  const noteWrites = notes?.writes ?? [];
  for (const write of noteWrites) dependencies.writeFile(write.path, write.text);
  return notes;
}

/**
 * What onboard does once the host file holds `host`: what doctor offers to create, the services `options` and `terminal` call for, the `atomaut` command, doctor's checks, and the ending, all through `deps`:
 * whether this machine is set up, and what to run next. WHAT IS CREATED IS CREATED BEFORE ANY SERVICE STARTS: it may be written to the host file, which a board reads only as it starts, and a board
 * restarted here would be checked while it came up.
 * herdr can be removed since the first step, and the services all need it, so none is started without it.
 * @param ending what the ending reads
 * @param ending.options the command's options
 * @param ending.terminal whether the web terminal is set up
 * @param ending.host the host file as onboard has written it
 * @param dependencies the session's dependencies
 */
async function finishOnboard({ options, terminal, host }: FinishOnboardInput, dependencies: Session) {
  if (options.start && dependencies.which("herdr") === null) refuseWithoutHerdr("`herdr` is no longer on PATH", "after the host file was written and before any service was started", dependencies);
  await offerRepairs(await dependencies.diagnose(), consentOf(options, dependencies), dependencies);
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

/**
 * The host file, its pointer, the update channel when one is given, and, without `autoUpdate`, the mark that updates are off on purpose: each written whole, and the repositories it offers said.
 * The pointer is written so a shell with no `ATOMAUT_HOST` finds the host file.
 * @param files the host file's path and settings, and the update's choices
 * @param files.hostFile the host file's path
 * @param files.next the host file as it will be written
 * @param files.updateChannel the channel to write, or undefined to leave it as it is
 * @param files.autoUpdate whether the auto-update service is set up
 * @param dependencies the session's dependencies
 */
function writeHostFiles({ hostFile, next, updateChannel, autoUpdate }: HostFilesInput, dependencies: Session) {
  dependencies.writeFile(hostFile, `${JSON.stringify(next, null, 2)}\n`);
  dependencies.writeFile(hostPointerPath(dependencies.env, dependencies.home), `${hostFile}\n`);
  if (updateChannel !== undefined) dependencies.writeFile(updateChannelPath(dependencies.env, dependencies.home), `${updateChannel}\n`);
  if (!autoUpdate) dependencies.writeFile(updatesOffPath(dependencies.env, dependencies.home), UPDATES_OFF_TEXT);
  const names = Object.keys(next.clones as Record<string, string>).toSorted(compareCodeUnits);
  dependencies.say.done(`Settings written to ${inHome(hostFile, dependencies.home)} (${names.length === 1 ? "1 repository" : `${names.length} repositories`})`, names.join(", "));
}

/**
 * Install the browsers `ticket:capture` drives, as the person who runs onboard, without root, and check that both builds start. The system libraries are
 * installed only when this process is root or `sudo -n` works; otherwise the command is said, as the other steps say theirs, and onboard goes on.
 * An install that reports a problem still says it when the browsers start, since the note is worth reading.
 * @param dependencies the session's dependencies
 * @returns whether both builds start, which is what sets `tickets.capture`.
 */
function isChromiumSetUp(dependencies: Session): boolean {
  const browsers = dependencies.run("node", [PLAYWRIGHT_CLI, "install", "chromium"]);
  const notes: string[] = browsers.status === 0 ? [] : [`the Chromium browsers did not install: ${firstLine(browsers)}`];
  const { report, notes: libraryNotes } = chromiumAfterLibraries(dependencies);
  notes.push(...libraryNotes);
  return isChromiumReady(chromiumProblems(report), notes, dependencies.say);
}

/**
 * Says whether the browsers for page captures are ready, or the notes of their install when they are not, or when the install reported a problem.
 * @param problems what is not ready, empty when both builds start
 * @param notes the notes of the browsers' install
 * @param say where the lines are said
 * @returns whether both builds start
 */
function isChromiumReady(problems: readonly string[], notes: readonly string[], say: OnboardOutput): boolean {
  if (problems.length > 0) say.failed("Browsers for page captures are not ready", [...notes, ...problems].join("\n"));
  else {
    say.done("Browsers for page captures installed");
    if (notes.length > 0) say.warning("Installing the browsers reported a problem", notes.join("\n"));
  }
  return problems.length === 0;
}

/**
 * The Chromium report, read again after the system libraries are installed when a build lacks them and this process may install them.
 * @param dependencies the session's dependencies
 * @returns the report, and the note of a library install that failed
 */
function chromiumAfterLibraries(dependencies: Session): ChromiumStep {
  const report = dependencies.chromium();
  if (!hasMissingLibraries(report) || !canInstallLibraries(dependencies)) return { report, notes: [] };
  const notes = installLibraries(dependencies);
  return { report: dependencies.chromium(), notes };
}

const canInstallLibraries = (dependencies: Session): boolean => dependencies.isRoot() || dependencies.run("sudo", ["-n", "true"]).status === 0;

/**
 * Installs the browsers' system libraries, as root or through `sudo -n`.
 * @param dependencies the session that runs the installer
 * @returns the note of an install that failed, if it did
 */
function installLibraries(dependencies: Session): string[] {
  const libraries = dependencies.isRoot()
    ? dependencies.run("node", [PLAYWRIGHT_CLI, "install-deps", "chromium"])
    : dependencies.run("sudo", ["-n", "node", PLAYWRIGHT_CLI, "install-deps", "chromium"]);
  return libraries.status === 0 ? [] : [`the Chromium libraries did not install: ${firstLine(libraries)}`];
}

/**
 * The profile to set up from: read when its file is there, else asked for at a terminal and written there (mode 600), else refused by name. The questions
 * are asked of the repositories `--repo` names, or asked for when none was given.
 * A profile holds no secret, so a copy of it sets up another machine; a complete profile is asked only for the tracker's key and the reviewer App's private key, when its file is not there yet.
 * @param options the command's options
 * @param held the host file's clones, kept as they are
 * @param dependencies the session's dependencies
 */
async function profileFor(options: OnboardOptions, held: Readonly<Record<string, string>>, dependencies: Session): Promise<Profile> {
  const path = profilePathOf(options.profile ?? "", dependencies.env, dependencies.home);
  if (dependencies.exists(path)) return readSavedProfile({ path, deps: dependencies });
  if (!dependencies.interactive) {
    throw new OnboardRefusal(`there is no profile at ${path}. A profile is the answers onboard asks, saved as JSON with no secret in it; run \`atomaut onboard --profile ${options.profile}\` at a terminal to answer them and write it there, or copy one from another machine to ${path}.`);
  }
  const profile = await askProfile({ ask: dependencies.ask }, await profileRepos(options, held, dependencies), dependencies.catalog());
  dependencies.writeFile(path, profileText(profile));
  dependencies.say.done(`Answers saved to ${inHome(path, dependencies.home)}: copy it to set up another machine; it holds no secret`);
  return profile;
}

function readSavedProfile({ path, deps: dependencies }: SavedProfileInput): Profile {
  try {
    return parseProfile(dependencies.readFile(path), dependencies.catalog());
  } catch (error) {
    if (error instanceof ProfileRefusal) throw new OnboardRefusal(`${path}: ${error.message}`);
    throw error;
  }
}

/**
 * What the profile records of the repositories: `--repo`'s, else those picked from the folder and the code host (each with its repository, so a copy of the profile clones them), else those named by path.
 * @param options the command's options
 * @param held the host file's clones, kept as they are
 * @param dependencies the session's dependencies
 */
async function profileRepos(options: OnboardOptions, held: Readonly<Record<string, string>>, dependencies: Session): Promise<ProfileRepository[]> {
  const byPath = (repos: readonly string[]): ProfileRepository[] => repos.map((text) => parseRepository(text, dependencies)).map(([name, path]) => ({ name, path }));
  if (options.repos.length > 0) return byPath(options.repos);
  const picked = await pickedRepositories(held, dependencies);
  if (picked !== null) return picked.map(({ name, path, fullName }) => ({ name, remote: fullName, path: inHome(path, dependencies.home) }));
  return byPath(await askRepositories(dependencies));
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) {
  try {
    await onboardFromCommandLine();
  } catch (error) {
    console.error(`atomaut onboard: ${(error as Error).message}`);
    process.exitCode = 2;
  }
}
