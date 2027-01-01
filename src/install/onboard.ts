// @ts-check

import { homedir } from "node:os";
import type { ParseArgsConfig } from "node:util";
import { parseArgs } from "node:util";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { resolveProviders } from "../ticket-mode/providers/providers.ts";
import { houseNotes } from "./host/house-notes.ts";
import type { HouseNotes } from "./host/house-notes.types.ts";
import { FORMAT_VERSION } from "./migration/host-format.ts";
import type { HostFilesInput, SettingsInput, SettingsResult, WrittenSettingsInput } from "./onboard.types.ts";
import { conventionSettings, conventionsSetup } from "./onboard/conventions-setup.ts";
import { ensureHerdr, isTerminalSetUp, setUpHerdrIntegrations } from "./onboard/herdr-setup.ts";
import { inHome } from "./onboard/home-paths.ts";
import { currentHost, heldClones, readHostText, ticketsOf } from "./onboard/host-file.ts";
import { machineDependencies } from "./onboard/machine-dependencies.ts";
import { onboardOutput } from "./onboard/onboard-output.ts";
import { providerBlocksOf } from "./onboard/onboard-profile.ts";
import type { Profile } from "./onboard/onboard-profile.types.ts";
import { runPluginSteps } from "./onboard/plugin-steps.ts";
import { blocksOf, fill, providersWith } from "./onboard/provider-blocks.ts";
import { cloneOrganisationAnswer, clonesOf } from "./onboard/repository-clones.ts";
import { isChromiumSetUp } from "./onboard/run/chromium-step.ts";
import { finishOnboard } from "./onboard/run/finish.ts";
import { profileFor } from "./onboard/run/saved-profile.ts";
import { OnboardRefusalError } from "./onboard/run-inputs.ts";
import type { OnboardDependencies, OnboardOptions, Session } from "./onboard/run-inputs.types.ts";
import { hostFilePath, hostPointerPath } from "./paths.ts";
import type { UpdateChannel } from "./service.ts";
import { defaultServiceDependencies, updateChannelPath } from "./service.ts";
import { UPDATES_OFF_TEXT, updatesOffPath } from "./update/update-safety.ts";

export { herdrStep } from "./onboard/herdr-setup.ts";
export { whichOn } from "./onboard/machine-dependencies.ts";
export { OnboardRefusalError } from "./onboard/run-inputs.ts";
export type { HerdrStepDependencies, OnboardDependencies, OnboardOptions } from "./onboard/run-inputs.types.ts";
export { onboardServices, startEach, startServices } from "./onboard/service-starts.ts";
export type { ServiceOutcome } from "./onboard/service-starts.types.ts";

/** The command line's flags. */
const FLAGS = {
  repo: { type: "string", multiple: true, default: [] }, "linear-keychain": { type: "string" }, "linear-key-file": { type: "string" },
  profile: { type: "string" }, "no-start": { type: "boolean", default: false }, "no-terminal": { type: "boolean", default: false },
  "no-auto-update": { type: "boolean", default: false }, "update-channel": { type: "string" }, verbose: { type: "boolean", default: false },
} satisfies ParseArgsConfig["options"];

export async function onboardFromCommandLine(): Promise<void> {
  const options = commandOptions(process.argv.slice(2));
  const services = defaultServiceDependencies();
  await onboard(options, machineDependencies(homedir(), services));
}

const UPDATE_CHANNELS: ReadonlySet<string> = new Set<UpdateChannel>(["release", "main"]);

const isUpdateChannel = (channel: string): channel is UpdateChannel => UPDATE_CHANNELS.has(channel);

function commandOptions(arguments_: string[]): OnboardOptions {
  const { values } = parseArgs({ args: arguments_, strict: true, options: FLAGS });
  const channel = values["update-channel"];
  if (channel !== undefined && !isUpdateChannel(channel)) throw new OnboardRefusalError(`--update-channel ${channel} is not release or main`);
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
  const { host, isFirstSetUp } = await foundHost(hostFile, dependencies);
  const clones = await clonesOf({ options, profile, host, deps: dependencies });
  const { next, terminal } = await settingsOf({ options, profile, host, clones }, dependencies);
  writeHostFiles({ hostFile, next, updateChannel: options.updateChannel, autoUpdate: options.autoUpdate }, dependencies);
  await finishOnboard({ options, terminal, host: next, isFirstSetUp }, dependencies);
  return hostFile;
}

/** The host file at `hostFile` as this run found it, read through `dependencies`, and whether there was none: then the machine is set up for the first time. */
async function foundHost(hostFile: string, dependencies: Session) {
  const isFirstSetUp = !dependencies.exists(hostFile);
  return { host: await currentHost(hostFile, dependencies), isFirstSetUp };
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
