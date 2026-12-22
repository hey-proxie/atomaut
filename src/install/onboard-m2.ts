/**
 * Split out of `src/install/onboard.ts` so every part stays within 500 lines (max-lines burndown, module 52 declarations).,Moved: Consent, INTEGRATION_WORDS, NOTHING_YET, Offer, PlannedBlocks, PluginContext, REQUIRED, SERVICE_WORDS, alreadyWords, askingConsent, blocksOf, consentOf, conventionsSetup, currentHost, decidedBy, ensureHerdr, fill, finishOnboard, flagsOf, heldClones, installOrRefuse, installTerminal, installWebTerminal, installed, installedWords, isOffered, isSwitchedOff, joinWords, mayInstallLibraries, offerRepairs, offersOf, onboard, onboardServices, parseHostText, pathNote, plannedProviders, providersWith, refuseWithoutHerdr, runOffer, runPluginSteps, runSteps, sayConventions, sayDisabled, sayIfSwitchedOff, sayPlugin, sayServices, setUpChromium, setUpHerdrIntegrations, setUpPlugin, setUpTerminal, setUpWords, ticketsOf. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { delimiter, dirname, join } from "node:path";
import {
  type BlockReport, DEFAULT_PROVIDER, type Providers, resolveProviders,
} from "../ticket-mode/providers.ts";
import {
  blockOf, CONCERN_LABEL, CONCERN_OF_BLOCK, PROVIDER_BLOCKS, type ProviderBlock,
} from "../plugins/concerns.ts";
import { coreRowsHelpers, realMode, realPlace, realProbe } from "../plugins/active.ts";
import { messagingHelpers } from "../messaging/plugin-helpers.ts";
import { type LoadResult, settingsOfBlock } from "../plugins/loader.ts";
import { corePolicy } from "../plugins/policy.ts";
import { publishingHelpers } from "../plugins/publishing-helpers.ts";
import { gateHelpers } from "../plugins/reviewing-gate.ts";
import type {
  Catalog, CatalogPlugin, OnboardStep, OnboardStepDeps, PluginDeps, PluginSettings,
  RunnableRepair, StepResult,
} from "../plugins/manifest.ts";
import { type Contract } from "../ticket-mode/plugin-contract.ts";
import { agentOrgHome, hostFilePath } from "./paths.ts";
import { chromiumProblems, lacksLibraries, PLAYWRIGHT_CLI } from "./chromium.ts";
import { type ServiceName } from "./service.ts";
import { DEFAULT_TERMINAL_PORT, pluginRoot, TERMINAL_PLUGIN, terminalAddress } from "./terminal.ts";
import { handInstallCommand, HerdrInstallRefusal, herdrInstallDir } from "./herdr-install.ts";
import { HERDR_INTEGRATIONS, type HerdrIntegration } from "./herdr-upkeep.ts";
import { describeMoves, planHostFix, writeHostFix } from "./migrate-host.ts";
import { providerBlocksOf, type Profile } from "./onboard-profile.ts";
import { type ConventionsStep } from "./plugin-install.ts";
import { type Check } from "./doctor.ts";
import { messageOf, needsFix } from "./doctor-repair.ts";
import { type Prompts } from "./prompts.ts";
import { type OnboardOutput, onboardOutput } from "./onboard-output.ts";
import { COMMAND_CHECK_NAME } from "./shell-command.ts";
import {
  OnboardRefusal, clonesOf, confirmedOrStopped, contractOf, conventionSettings, firstLine,
  houseNotesOf, inHome, installIntegration, installLibraries, installPlugin, isObject,
  jsonOrRefuse, profileFor, readHostText, sayChecks, sayEnding, setUpCommand, textOrRefuse,
  writeHostFiles,
} from "./onboard-m1.ts";
import type {
  HerdrStepDeps, OnboardDeps, OnboardOptions, ServiceOutcome, Session,
} from "./onboard-m1.ts";

/** The services onboard REQUIRES: one of these refusing to start fails onboard, and any other is said and passed over. */
export const REQUIRED: readonly ServiceName[] = ["instance", "ui"];

/** What a person calls each service. */
const SERVICE_WORDS: Readonly<Record<ServiceName, string>> = { herdr: "herdr", instance: "queue", ui: "board", terminal: "worker terminal", "auto-update": "auto-update", watchdog: "watchdog", listener: "voice listener" };

/** How far onboard got when the herdr step stopped it. */
const NOTHING_YET = "before anything was written or started";

/** What a person calls each agent herdr has an integration for. */
const INTEGRATION_WORDS: Readonly<Record<HerdrIntegration, string>> = { claude: "Claude", codex: "Codex", opencode: "OpenCode" };

type PlannedBlocks = ReturnType<typeof providerBlocksOf>;

/** Write the host file and the notes, install the conventions plugin, and start the services. @returns the host file's path */
export async function onboard(options: OnboardOptions, injected: OnboardDeps): Promise<string> {
  const deps: Session = { ...injected, say: onboardOutput(injected.out, { verbose: options.verbose, color: injected.color }) };
  await ensureHerdr(deps);
  const hostFile = hostFilePath(deps.env, deps.home, (path) => readHostText(path, deps));
  const profile = options.profile === undefined ? null : await profileFor(options, heldClones(hostFile, deps), deps);
  const host = await currentHost(hostFile, deps);
  const tickets = ticketsOf(host);
  const clones = await clonesOf(options, profile, host, deps);

  const existing = resolveProviders(host, deps.catalog()).blocks;
  const planned = profile === null ? null : providerBlocksOf(profile);
  const stepped = await runPluginSteps({ options, host, tickets, planned, answered: profile !== null, clones, existing }, deps);
  const terminal = options.terminal && await setUpTerminal(deps);
  setUpHerdrIntegrations(deps);
  const capture = setUpChromium(deps);
  const { plugin, contract } = conventionsSetup(profile, deps);
  const notes = houseNotesOf(profile, tickets, deps);

  const providers = providersWith(tickets, blocksOf({ planned, terminal }));
  // A plugin's step decides its settings outright: it was given the block's own, so it keeps the ones it means to keep.
  // A plugin that chose nothing leaves its block alone: the blocks onboard installs are written above (`blocksOf`), so this only adds what a plugin's steps chose.
  for (const [block, set] of Object.entries(stepped)) if (Object.keys(set).length > 0) providers[block] = { ...fill(providers[block], {}), ...set };
  const { pluginKeys, prReview } = conventionSettings(profile, plugin, contract);
  // `tickets.capture` is written only where it is absent, and only as true: a machine whose browsers do not start keeps what the host file says, or nothing.
  const next = { ...host, clones, tickets: fill({ ...tickets, providers }, { pick: planned?.pick, ...pluginKeys, prReview, ...(notes?.keys ?? {}), capture: capture || undefined }) };
  writeHostFiles({ hostFile, next, updateChannel: options.updateChannel }, deps);
  await finishOnboard({ options, terminal, host: next }, deps);
  return hostFile;
}

/** The host file's `tickets` object, or `{}` when it has none. */
const ticketsOf = (host: Record<string, unknown>): Record<string, unknown> => (isObject(host.tickets) ? host.tickets : {});

/**
 * Installs the conventions plugin `profile` names and reads what came of it: `plugin` is the install step, null when `profile` names no conventions, and
 * `contract` what the installed plugin provides, null when it has none. `profile` is the profile being set up and `deps` the session's dependencies.
 */
function conventionsSetup(profile: Profile | null, deps: Session): { plugin: ConventionsStep | null; contract: Contract | null } {
  const plugin = profile?.conventions === undefined ? null : installPlugin(profile.conventions, deps);
  if (plugin !== null) sayConventions(profile?.conventions?.plugin ?? "", plugin, deps.say);
  const contract = plugin?.installPath === null || plugin === null ? null : contractOf(plugin.installPath, deps);
  return { plugin, contract };
}

/**
 * What onboard does once the host file holds `host`: what doctor offers to create, the services `options` and `terminal` call for, the `atomaut` command, doctor's checks, and the ending, all through `deps`:
 * whether this machine is set up, and what to run next. WHAT IS CREATED IS CREATED BEFORE ANY SERVICE STARTS (HEY-8): it may be written to the host file, which a board reads only as it starts, and a board
 * restarted here would be checked while it came up.
 */
async function finishOnboard({ options, terminal, host }: Readonly<{ options: OnboardOptions; terminal: boolean; host: Readonly<Record<string, unknown>> }>, deps: Session) {
  // herdr removed since the first step: the herdr, instance, ui and terminal services all need it, so none is started without it.
  if (options.start && deps.which("herdr") === null) refuseWithoutHerdr("`herdr` is no longer on PATH", "after the host file was written and before any service was started", deps);
  await offerRepairs(await deps.diagnose(), consentOf(options, deps), deps);
  const services = options.start ? await deps.startServices(onboardServices({ terminal, autoUpdate: options.autoUpdate })) : [];
  sayServices(services, deps.say);
  const commandProblem = await setUpCommand(host, deps);
  sayChecks(await deps.diagnose(), deps.say, new Set(commandProblem ? [COMMAND_CHECK_NAME] : []));
  sayEnding(services, deps);
}

/** A row whose repair onboard runs: it creates something, which is asked first, or it writes a setting onboard would write itself (`Repair.atOnboarding`). */
type Offer = Readonly<{ name: string; repair: RunnableRepair }>;

/** Whether to create what a repair names. */
type Consent = (creates: string) => Promise<boolean>;

/** Runs the repair of each offer among `checks` that creates nothing, or whose creation `consent` gives, saying through `deps` what each did (HEY-8). */
async function offerRepairs(checks: readonly Check[], consent: Consent, deps: Session): Promise<void> {
  for (const offer of offersOf(checks)) {
    if (offer.repair.creates === undefined || (await consent(offer.repair.creates))) await runOffer(offer, deps);
  }
}

const offersOf = (checks: readonly Check[]): Offer[] => checks.filter(needsFix).flatMap(({ name, repair }) =>
  (repair === undefined || repair.item !== undefined || !isOffered(repair) ? [] : [{ name, repair }]));

/** Whether onboard runs a repair of this kind at all: one a person must make names its item and is not run. */
const isOffered = (repair: RunnableRepair): boolean => repair.creates !== undefined || repair.atOnboarding === true;

/** Runs the repair of an offer, saying through `deps` what it did, or why it could not: onboard goes on either way. */
async function runOffer({ name, repair }: Offer, deps: Session): Promise<void> {
  const result = await repair.run().catch((err: unknown) => ({ ok: false, line: messageOf(err) }));
  if (result.ok) deps.say.done(result.line);
  else deps.say.warning(`Could not repair ${name}`, result.line);
}

/** Yes on a profile run, which `options` name, since the profile is the consent, as `doctor --fix` is; asked through `deps` of a person at a terminal; no otherwise. */
function consentOf(options: OnboardOptions, deps: Session): Consent {
  if (options.profile !== undefined) return async () => true;
  return deps.interactive ? askingConsent(deps.prompts) : async () => false;
}

/** Asks each creation through `prompts`, yes by default. A person who stops a question (Ctrl-C, Esc) is asked nothing more. */
function askingConsent(prompts: Prompts): Consent {
  let stopped = false;
  return async (creates) => {
    if (stopped) return false;
    const answer = await confirmedOrStopped(prompts, `Create ${creates}?`);
    stopped = answer === null;
    return answer === true;
  };
}

/** The services onboard starts: herdr first, since the instance and the terminal start after it, then the instance and the ui always, the terminal when it is set up, auto-update unless opted out, and the watchdog, which restarts a stalled instance (A11-363). */
export function onboardServices({ terminal, autoUpdate }: { terminal: boolean; autoUpdate: boolean; }): ServiceName[] {
  return ["herdr", "instance", "ui", ...(terminal ? ["terminal" as const] : []), ...(autoUpdate ? ["auto-update" as const] : []), "watchdog"];
}

/** Says the services that run in one ✓ line, and each that does not in a ✗ line with what the service said. */
function sayServices(outcomes: readonly ServiceOutcome[], say: OnboardOutput): void {
  const running = outcomes.filter(({ ok }) => ok);
  if (running.length > 0) say.done(`Started: ${running.map(({ name }) => SERVICE_WORDS[name]).join(", ")}`, ...running.map(({ line }) => line));
  for (const { name, line } of outcomes.filter(({ ok }) => !ok)) say.failed(`The ${SERVICE_WORDS[name]} did not start properly`, line);
}

/**
 * Runs the onboard steps of each bundled plugin the host will enable (A11-159), in block order, giving each the block's settings as the steps before it left them, and says what each
 * step says. @returns the settings the steps chose, by block, for the caller to write. A plugin the loader refuses is refused by name, unless only its `create` threw (a key that is
 * not stored yet): onboard needs its module, not its implementation, and is the step that stores the key.
 */
async function runPluginSteps({ options, host, tickets, planned, answered, clones, existing }: Readonly<{ options: OnboardOptions; host: Record<string, unknown>; tickets: Record<string, unknown>; planned: PlannedBlocks | null; answered: boolean; clones: Readonly<Record<string, string>>; existing: Providers["blocks"] }>,
  deps: Session): Promise<Record<string, Record<string, unknown>>> {
  const providers = plannedProviders({ host, tickets, planned, catalog: deps.catalog() });
  sayDisabled(providers, existing, deps);
  const stateDir = typeof host.stateDir === "string" ? host.stateDir : join(deps.home, ".local", "state", "atomaut");
  const pluginDeps: PluginDeps = { env: deps.env, stateDir, log: (line) => deps.say.note(line), fetch: (input, init) => deps.fetch(input, init),
    exec: deps.exec, execAsync: (file, args, options) => Promise.resolve(deps.exec(file, args, options)), readFile: deps.readFile, mode: realMode, probe: realProbe, messaging: messagingHelpers(), pick: "assigned", clones, policy: corePolicy(),
    publishing: publishingHelpers(), reviewing: gateHelpers(), rows: coreRowsHelpers, place: realPlace };
  const result = await deps.loadPlugins(providers, pluginDeps);
  const unbuilt = new Set(result.unbuilt.map(({ plugin }) => plugin.name));
  const refused = result.refusals.filter(({ plugin }) => !unbuilt.has(plugin));
  if (refused.length > 0) throw new OnboardRefusal(refused.map(({ plugin, concern, why }) => `the ${concern} plugin ${plugin} was refused: ${why}`).join("; "));
  const chosen: Record<string, Record<string, unknown>> = {};
  // In block order, so the lines read as the host file's blocks do: the tracker first. A plugin whose `create` threw is in `unbuilt`, and is no later for that.
  const inBlockOrder = (plugin: CatalogPlugin): number => PROVIDER_BLOCKS.indexOf(blockOf(plugin.concern) as ProviderBlock);
  for (const loaded of [...result.loaded, ...result.unbuilt].sort((a, b) => inBlockOrder(a.plugin) - inBlockOrder(b.plugin))) {
    const block = blockOf(loaded.plugin.concern);
    if (block !== null) chosen[block] = await setUpPlugin(loaded, block, { options, planned, answered, providers, existing, pluginDeps, deps });
  }
  return chosen;
}

type PluginContext = Readonly<{ options: OnboardOptions; planned: PlannedBlocks | null; answered: boolean; providers: Providers; existing: Providers["blocks"]; pluginDeps: PluginDeps; deps: Session }>;

/** Runs the steps of `plugin`'s `module` for its `block`, with what onboard knows in `context`, and says what they came to. @returns the settings the steps chose */
async function setUpPlugin({ plugin, module }: LoadResult["unbuilt"][number], block: ProviderBlock, context: PluginContext): Promise<Record<string, unknown>> {
  const { options, planned, answered, providers, existing, pluginDeps, deps } = context;
  const stepDeps = { ...pluginDeps, interactive: deps.interactive, answered, ask: deps.ask, askSecret: deps.askHidden, writeFile: deps.writeFile, platform: deps.platform, home: deps.home,
    agentOrgHome: agentOrgHome(deps.env, deps.home), flags: flagsOf(block, options, planned) };
  const answers = await runSteps(module.onboardSteps, settingsOfBlock(providers.blocks[block]), stepDeps);
  sayPlugin({ plugin, answers, installed: installedWords(block, providers, existing) }, deps.say);
  return decidedBy(answers);
}

/**
 * What a person named for a plugin's settings, on the command line or in the profile: the tracker's key (`--linear-keychain`, `--linear-key-file`), and the App the profile names for the reviewer
 * (`reviewerApp`, which the code host's step copies the key of).
 */
const flagsOf = (block: ProviderBlock, options: OnboardOptions, planned: PlannedBlocks | null): PluginSettings => {
  if (block === "tracker") return { keychain: options.keychain, keyFile: options.keyFile };
  return block === "codeHost" && planned?.reviewerApp !== undefined ? { reviewerApp: planned.reviewerApp } : {};
};

/** Runs `steps` in order through `stepDeps`, each given the block's `settings` as the steps before it left them. */
async function runSteps(steps: readonly OnboardStep[], settings: PluginSettings, stepDeps: OnboardStepDeps): Promise<StepResult[]> {
  const answers: StepResult[] = [];
  let current = settings;
  for (const step of steps) {
    // A step that THROWS refuses onboard by its sentence: it asked for something that cannot be done (a key's path that is not absolute), and nothing is written.
    answers.push(await step.run(current, stepDeps).catch((error: unknown) => { throw new OnboardRefusal(error instanceof Error ? error.message : String(error)); }));
    current = { ...current, ...decidedBy(answers.slice(-1)) };
  }
  return answers;
}

/** The settings the `answers` decided, a later answer's over an earlier one's. */
function decidedBy(answers: readonly StepResult[]): Record<string, unknown> {
  // A setting a step leaves `undefined` is one it has no opinion on: the block keeps what it holds.
  return Object.fromEntries(answers.flatMap((answer) => Object.entries(answer.settings ?? {}).filter(([, value]) => value !== undefined)));
}

/** The providers the host file will hold once onboard has written it, as far as which plugin each block names: the profile's blocks beside the file's own. */
function plannedProviders({ host, tickets, planned, catalog }: Readonly<{ host: Record<string, unknown>; tickets: Record<string, unknown>; planned: PlannedBlocks | null; catalog: Catalog }>): Providers {
  const names = providersWith(tickets, { tracker: planned?.tracker ?? { provider: DEFAULT_PROVIDER.tracker }, codeHost: planned?.codeHost, publish: planned?.publish, reviewer: planned?.reviewer, exposure: planned?.exposure });
  try {
    return resolveProviders({ ...host, tickets: { ...tickets, providers: names } }, catalog);
  } catch (err) {
    throw new OnboardRefusal(`the providers onboard would write are refused, so nothing is written: ${(err as Error).message}`);
  }
}

/**
 * The providers block by block. Each planned block is filled, never overwritten: a key the host file holds is kept, and a block a profile does not name is left
 * alone.
 */
function providersWith(tickets: Record<string, unknown>, blocks: Record<string, Record<string, unknown> | undefined>): Record<string, unknown> {
  const providers: Record<string, unknown> = isObject(tickets.providers) ? { ...tickets.providers } : {};
  for (const [name, values] of Object.entries(blocks)) {
    if (values !== undefined) providers[name] = fill(providers[name], values);
  }
  return providers;
}

/** `block` with each of `values` it does not hold yet: a key the block already holds is kept as it is (A11-145). */
function fill(block: unknown, values: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const current = isObject(block) ? block : {};
  const missing = Object.entries(values).filter(([key, value]) => value !== undefined && current[key] === undefined);
  return { ...current, ...Object.fromEntries(missing) };
}

/** The sentence under `--verbose` of what onboard did to a block's plugin: it installed it as the concern's, or the host file already names it (A11-163). */
function installedWords(block: ProviderBlock, providers: Providers, existing: Providers["blocks"]): string {
  const { provider } = providers.blocks[block];
  const label = CONCERN_LABEL[CONCERN_OF_BLOCK[block]];
  const held = existing[block];
  return held.from === "block" && held.provider === provider ? alreadyWords(provider, label, held) : `installed ${provider} as the ${label}`;
}

/** What onboard says of a plugin the host file already names, for `--verbose`: it is the concern's, or it is installed and switched off, which onboard leaves as it is. */
const alreadyWords = (provider: string, label: string, held: BlockReport): string =>
  (held.enabled ? `${provider} is already the ${label}` : `${provider} is already installed as the ${label}, and disabled: onboard leaves it off`);

/** Says each plugin the host file names that is installed and switched off, which onboard leaves off. It is not loaded, so its steps do not run. */
function sayDisabled(providers: Providers, existing: Providers["blocks"], deps: Session): void {
  for (const block of PROVIDER_BLOCKS) sayIfSwitchedOff(providers.blocks[block].provider, existing[block], deps);
}

function sayIfSwitchedOff(provider: string, held: BlockReport, deps: Session): void {
  const plugin = deps.catalog().plugins.find(({ name }) => name === provider);
  if (plugin !== undefined && isSwitchedOff(held, provider)) deps.say.note(`${setUpWords(plugin)}: switched off; onboard leaves it off`);
}

/** Whether the host file names `provider` for the block and has it switched off. */
const isSwitchedOff = (held: BlockReport, provider: string): boolean => held.from === "block" && held.provider === provider && !held.enabled && provider !== "none";

/**
 * Says what a plugin's steps came to (A11-222): a step with a `summary` is its own ✓ or ✗ line, one without says nothing when it passed (its detail shows under `--verbose`), and then the plugin's line in setup words: ✓ when every
 * step passed, else ✗ with the fix of the steps that said none of their own. A failing step that already drew its ✗ is not counted twice.
 */
function sayPlugin({ plugin, answers, installed }: Readonly<{ plugin: CatalogPlugin; answers: readonly StepResult[]; installed: string }>, say: OnboardOutput): void {
  say.detail(installed);
  for (const answer of answers) {
    if (answer.summary !== undefined) (answer.ok ? say.done(answer.summary, answer.detail) : say.failed(answer.summary, answer.detail));
    else if (answer.ok) say.detail(answer.detail);
  }
  const failing = answers.filter(({ ok }) => !ok);
  const words = setUpWords(plugin);
  if (failing.length === 0) return say.done(words);
  const unsaid = failing.filter(({ summary }) => summary === undefined);
  if (unsaid.length === 0) return say.failedAbove(words);
  say.failed(words, unsaid.map(({ detail }) => detail).filter((detail) => detail !== "").join("\n") || "Run `atomaut doctor` to see what is missing.");
}

/** What a person reads of a plugin once it is set up: its manifest's `setUp` sentence, else its description, never its bare name. */
const setUpWords = (plugin: Pick<CatalogPlugin, "setUp" | "description">): string => plugin.setUp ?? plugin.description;

/**
 * The provider blocks onboard fills (A11-163): each plugin the machine uses is INSTALLED AND ENABLED, as `atomaut plugin install` would write it: `provider` and `enabled: true`, beside
 * the profile's settings. The tracker and the code host always, so a fresh machine ends with a `linear` and a `github` block that `plugin list`, `disable` and `config` and the Settings page
 * read; each optional concern whose choice is not `none` too. The profile's reviewer identity and the terminal the exposure takes are added. The tracker's own settings are its plugin's
 * steps' (`runPluginSteps`).
 */
function blocksOf({ planned, terminal }: Readonly<{ planned: PlannedBlocks | null; terminal: boolean }>): Record<string, Record<string, unknown> | undefined> {
  return {
    tracker: installed(planned?.tracker ?? { provider: DEFAULT_PROVIDER.tracker }),
    codeHost: installed(planned?.codeHost ?? { provider: DEFAULT_PROVIDER.codeHost }),
    publish: planned === null ? undefined : installed(planned.publish),
    reviewer: planned === null ? undefined : installed(planned.reviewer),
    exposure: { ...installed(planned?.exposure ?? { provider: "local" }), terminal: terminal ? terminalAddress(DEFAULT_TERMINAL_PORT) : undefined },
  };
}

/** Says the conventions plugin's install: ready when it loads for a worker's session, else the last thing it said (what went wrong and what to run) as the fix. */
function sayConventions(plugin: string, step: ConventionsStep, say: OnboardOutput): void {
  if (step.installPath === null) say.failed(`The conventions plugin ${plugin} is not installed`, step.lines.at(-1) ?? "");
  else say.done(`Conventions plugin ready: ${plugin}`, ...step.lines);
}

/**
 * Install the browsers `ticket:capture` drives, as the person who runs onboard, without root, and check that both builds start. The system libraries are
 * installed only when this process is root or `sudo -n` works; otherwise the command is said, as the other steps say theirs, and onboard goes on (A11-151).
 * @returns whether both builds start, which is what sets `tickets.capture`.
 */
function setUpChromium(deps: Session): boolean {
  const notes: string[] = [];
  const browsers = deps.run("node", [PLAYWRIGHT_CLI, "install", "chromium"]);
  if (browsers.status !== 0) notes.push(`the Chromium browsers did not install: ${firstLine(browsers)}`);
  let report = deps.chromium();
  if (lacksLibraries(report) && mayInstallLibraries(deps)) {
    notes.push(...installLibraries(deps));
    report = deps.chromium();
  }
  const problems = chromiumProblems(report);
  if (problems.length > 0) deps.say.failed("Browsers for page captures are not ready", [...notes, ...problems].join("\n"));
  else {
    deps.say.done("Browsers for page captures installed");
    // The browsers start, so the machine can capture; an install that said otherwise is still worth reading.
    if (notes.length > 0) deps.say.warning("Installing the browsers reported a problem", notes.join("\n"));
  }
  return problems.length === 0;
}

const mayInstallLibraries = (deps: Session): boolean => deps.isRoot() || deps.run("sudo", ["-n", "true"]).status === 0;

/**
 * herdr, the first step (A11-223): when it is not on PATH, install the version this release pins, and say so in one line. It runs before the profile, the clones, the plugin steps and every write, since
 * the terminal, the integrations and the services all call herdr. A herdr at another version is left alone: replacing it ends live panes, so doctor warns and a person applies the pinned step.
 */
export async function ensureHerdr(deps: HerdrStepDeps): Promise<void> {
  if (deps.which("herdr") !== null) return;
  // A herdr already in the install dir, which PATH does not reach, is not replaced (it may be newer, or running): its directory is put on PATH instead.
  const there = join(herdrInstallDir(deps.env, deps.home), "herdr");
  const installed = deps.exists(there) ? { path: there, version: null } : await installOrRefuse(deps);
  const dir = dirname(installed.path);
  const onPath = (deps.env.PATH ?? "").split(delimiter).includes(dir);
  if (!onPath) deps.putOnPath(dir);
  if (deps.which("herdr") === null) refuseWithoutHerdr(`${installed.path} is there, but \`herdr\` is still not found on PATH`, NOTHING_YET, deps);
  if (installed.version !== null) deps.say.done(`Installed herdr v${installed.version}`, `at ${installed.path}`);
  if (!onPath) deps.say.note(pathNote(dir));
}

/** The words of the PATH line install.sh prints for its own directory (A11-185), for herdr's. */
const pathNote = (dir: string): string => `${dir} is not on your PATH. Add this line to your shell's rc file (~/.zshrc or ~/.bashrc), then open a new terminal:\n  export PATH="${dir}:$PATH"`;

/** Install the pinned herdr, or stop onboard with the reason and the hand command. A failure that is not a refusal is a bug, and is not dressed as one. */
async function installOrRefuse(deps: HerdrStepDeps): Promise<{ path: string; version: string }> {
  try {
    return await deps.installHerdr();
  } catch (err) {
    if (!(err instanceof HerdrInstallRefusal)) throw err;
    return refuseWithoutHerdr(err.message, NOTHING_YET, deps);
  }
}

/**
 * Stop onboard because herdr is not here (A11-223): a ✗ line with why and the exact command to run by hand, then a refusal that says how far onboard got (`stopped`). herdr runs every
 * worker's terminal, so nothing that needs it is set up or started without it.
 */
function refuseWithoutHerdr(why: string, stopped: string, deps: Pick<HerdrStepDeps, "platform" | "arch" | "env" | "say">): never {
  const command = handInstallCommand(deps.platform, deps.arch, deps.env);
  deps.say.failed(`herdr was not installed: ${why}`, `Run this, then run \`atomaut onboard\` again:\n${command}`);
  throw new OnboardRefusal(`stopped at herdr, ${stopped}`);
}

/**
 * Install herdr's `claude`, `codex` and `opencode` integrations (A11-184), on every machine from the first run, whatever the profile or flags (`--no-terminal` does not skip them): they are how herdr knows each
 * agent's state and resumes its session, and the board reads agent status from herdr. One line each. A failure is said with its reason and the command to run, and does not fail onboard: `doctor`
 * fails the row until it is installed, as it does for onboard's other optional steps.
 */
function setUpHerdrIntegrations(deps: Session): void {
  const results = HERDR_INTEGRATIONS.map((name) => ({ name, ...installIntegration(name, deps) }));
  const working = results.filter(({ failure }) => failure === null);
  if (working.length > 0) deps.say.done(`herdr knows ${joinWords(working.map(({ name }) => INTEGRATION_WORDS[name]))}`, ...working.map(({ done }) => done));
  for (const { name, failure } of results) if (failure !== null) deps.say.failed(`herdr does not know ${INTEGRATION_WORDS[name]} yet`, failure);
}

/** How a person lists `words`: "Claude", "Claude and Codex", "Claude, Codex and OpenCode". */
const joinWords = (words: readonly string[]): string =>
  words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

/**
 * Install bun and herdr web ui when they are missing. @returns whether the terminal service can run. A step that fails is said, with why,
 * and answers false: the web terminal is a convenience, and an install without it still runs tickets.
 */
async function setUpTerminal(deps: Session): Promise<boolean> {
  try {
    deps.say.done("Worker terminal installed", ...await installTerminal(deps));
    return true;
  } catch (err) {
    deps.say.failed("Worker terminal not set up", `${(err as Error).message}. The board shows no terminal link until it is; fix that, then run \`atomaut onboard\` again.`);
    return false;
  }
}

/** Installs what is missing of bun and the web terminal's plugin through `deps`. @returns what it installed, for `--verbose` */
async function installTerminal(deps: Session): Promise<string[]> {
  const bun = await deps.ensureBun();
  const ofBun = bun.installed ? [`installed bun at ${bun.path}, for the web terminal`] : [];
  if (pluginRoot(deps.herdrPlugins()) !== null) return ofBun;
  return [...ofBun, installWebTerminal(bun.path, deps)];
}

function installWebTerminal(bunPath: string, deps: Session): string {
  const bunDir = bunPath.slice(0, bunPath.lastIndexOf("/"));
  // At the newest RELEASE tag, never the default branch (A11-184): an install with no `--ref` pinned a commit of it, which nothing then moved. A tag that cannot be read fails this step.
  const tag = deps.newestPluginTag(TERMINAL_PLUGIN);
  const command = `herdr plugin install ${TERMINAL_PLUGIN} --ref ${tag} --yes`;
  // The plugin's build runs `bun install`, so bun's directory leads the PATH it runs with.
  const installed = deps.run("herdr", ["plugin", "install", TERMINAL_PLUGIN, "--ref", tag, "--yes"], { PATH: `${bunDir}:${deps.env.PATH ?? "/usr/bin:/bin"}` });
  if (installed.status !== 0) throw new OnboardRefusal(`\`${command}\` failed: ${firstLine(installed)}`);
  if (pluginRoot(deps.herdrPlugins()) === null) throw new OnboardRefusal(`herdr installed ${TERMINAL_PLUGIN}, but its plugins.json does not list it`);
  return `installed the herdr plugin ${TERMINAL_PLUGIN} ${tag}, the web terminal`;
}

/** A block that names a plugin, written enabled as `atomaut plugin install` writes it. `none` is no plugin, so a publisher or reviewer that is none is left as it is. */
const installed = (block: Record<string, unknown>): Record<string, unknown> => (block.provider === "none" ? block : { ...block, enabled: true });

/**
 * The host file's clones, for the picker to pre-tick and keep. A host file that is absent holds none; one that exists and cannot be read, is not JSON or is not an object is REFUSED by name, as `currentHost`
 * refuses it, before the person is asked anything: an unreadable file is not an empty one.
 */
function heldClones(hostFile: string, deps: Session): Record<string, string> {
  if (!deps.exists(hostFile)) return {};
  const clones = parseHostText(hostFile, textOrRefuse(hostFile, deps)).clones;
  return Object.fromEntries(Object.entries(isObject(clones) ? clones : {}).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
}

/**
 * The host file as an object, moved to the one shape first: an old key is moved into its provider block with a backup beside the file, exactly as
 * `doctor --fix` moves it. A file that would read differently after the move is refused, and nothing is written.
 */
async function currentHost(path: string, deps: Session): Promise<Record<string, unknown>> {
  const text = readHostText(path, deps);
  if (text === null) return {};
  const parsed = parseHostText(path, text);
  const fix = await planHostFix(text, deps.catalog());
  if (fix.kind === "refused") throw new OnboardRefusal(`${path}: ${fix.reason}`);
  if (fix.kind === "nothing") return parsed;
  const backup = writeHostFix(path, text, fix.text, 0o600, deps.now(), (file, body) => deps.writeFile(file, String(body)));
  deps.say.done(`Old settings in ${inHome(path, deps.home)} moved into its provider blocks (the old file is kept at ${inHome(backup, deps.home)})`, ...describeMoves(fix.moves));
  return JSON.parse(fix.text) as Record<string, unknown>;
}

/** The host file's text as an object. REFUSES text that is not JSON or not an object, by name, so onboard never writes over it. */
function parseHostText(path: string, text: string): Record<string, unknown> {
  const parsed = jsonOrRefuse(path, text);
  if (!isObject(parsed)) throw new OnboardRefusal(`${path} does not hold a JSON object`);
  return parsed;
}
