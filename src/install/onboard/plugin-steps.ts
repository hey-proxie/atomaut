/**
 * Runs the onboard steps of the bundled plugins the host enables, in block order, and says what each came to: its own lines, and its line in setup words.
 */

import { defaultStateDirectory } from "../../host/default-state-directory.ts";
import { messagingHelpers } from "../../messaging/providers/plugin-helpers.ts";
import { settingsOfBlock } from "../../plugins/activation/loader.ts";
import type { LoadResult } from "../../plugins/activation/loader.types.ts";
import { coreRowsHelpers, realMode, realPlace, realProbe } from "../../plugins/active.ts";
import type { ProviderBlock } from "../../plugins/concerns.ts";
import { blockOf, CONCERN_LABEL, CONCERN_OF_BLOCK, PROVIDER_BLOCKS } from "../../plugins/concerns.ts";
import { corePolicy } from "../../plugins/handed-to-plugins/policy.ts";
import { publishingHelpers } from "../../plugins/handed-to-plugins/publishing-helpers.ts";
import { gateHelpers } from "../../plugins/handed-to-plugins/reviewing-gate.ts";
import type { PluginDependencies } from "../../plugins/manifest.ts";
import type { CatalogPlugin } from "../../plugins/manifest.types.ts";
import type { OnboardStep, OnboardStepDependencies, PluginSettings, StepResult } from "../../plugins/manifest/module.types.ts";
import type { Providers } from "../../ticket-mode/providers/providers.types.ts";
import type { BlockReport } from "../../ticket-mode/providers/setting-reads.types.ts";
import { agentOrgHome } from "../paths.ts";
import type { OnboardOutput } from "./onboard-output.types.ts";
import type { PluginContext, PluginDependencyInput, PluginSayInput, PluginStepInput } from "./plugin-steps.types.ts";
import { plannedProviders } from "./provider-blocks.ts";
import type { PlannedBlocks } from "./provider-blocks.types.ts";
import { OnboardRefusalError } from "./run-inputs.ts";
import type { OnboardOptions, Session } from "./run-inputs.types.ts";

/**
 * What a person named for a plugin's settings, on the command line or in the profile: the tracker's key (`--linear-keychain`, `--linear-key-file`), and the App the profile names for the reviewer
 * (`reviewerApp`, which the code host's step copies the key of).
 * @param block the provider block whose settings are named
 * @param options the command's options, which name the tracker's key
 * @param planned the profile's provider blocks, or null without a profile
 */
const flagsOf = (block: ProviderBlock, options: OnboardOptions, planned: PlannedBlocks | null): PluginSettings => {
  if (block === "tracker") return { keychain: options.keychain, keyFile: options.keyFile };
  return block === "codeHost" && planned?.reviewerApp !== undefined ? { reviewerApp: planned.reviewerApp } : {};
};

/**
 * What onboard says of a plugin the host file already names, for `--verbose`: it is the concern's, or it is installed and switched off, which onboard leaves as it is.
 * @param provider the plugin's name
 * @param label the concern the plugin serves, as a person reads it
 * @param held the block the host file already names
 */
const alreadyWords = (provider: string, label: string, held: BlockReport): string =>
  (held.enabled ? `${provider} is already the ${label}` : `${provider} is already installed as the ${label}, and disabled: onboard leaves it off`);

/**
 * What a person reads of a plugin once it is set up: its manifest's `setUp` sentence, else its description, never its bare name.
 * @param plugin the catalog entry of the plugin
 */
const setUpWords = (plugin: Pick<CatalogPlugin, "setUp" | "description">): string => plugin.setUp ?? plugin.description;

/**
 * Whether the host file names `provider` for the block and has it switched off.
 * @param held the block the host file already names
 * @param provider the plugin's name
 */
const isSwitchedOff = (held: BlockReport, provider: string): boolean => held.from === "block" && held.provider === provider && !held.enabled && provider !== "none";

/**
 * Runs the onboard steps of each bundled plugin the host will enable, in block order, giving each the block's settings as the steps before it left them, and says what each
 * step says. @returns the settings the steps chose, by block, for the caller to write. A plugin the loader refuses is refused by name, unless only its `create` threw (a key that is
 * not stored yet): onboard needs its module, not its implementation, and is the step that stores the key.
 * Block order makes the lines read as the host file's blocks do: the tracker first.
 * @param input what the steps read: onboard's options, the host file, its tickets, the profile's blocks and the clones
 * @param input.options the command's options
 * @param input.host the host file as an object
 * @param input.tickets the host file's tickets object
 * @param input.planned the profile's provider blocks, or null without a profile
 * @param input.answered whether a profile answered the questions
 * @param input.clones the repositories' clone paths
 * @param input.existing the blocks the host file already names
 * @param dependencies the session's dependencies
 */
export async function runPluginSteps({ options, host, tickets, planned, answered, clones, existing }: PluginStepInput,
  dependencies: Session): Promise<Record<string, Record<string, unknown>>> {
  const providers = plannedProviders({ host, tickets, planned, catalog: dependencies.catalog() });
  sayDisabled(providers, existing, dependencies);
  const pluginDependencies = pluginDependenciesOf({ host, clones }, dependencies);
  const result = await dependencies.loadPlugins(providers, pluginDependencies);
  refuseRefusedPlugins(result);
  return setUpEachPlugin(result, { options, planned, answered, providers, existing, pluginDependencies, dependencies });
}

/**
 * Runs the steps of each loaded plugin in block order, and gives the settings the steps chose, by block.
 * @param result what the loader loaded, built and refused
 * @param context what each plugin's steps are run with
 */
async function setUpEachPlugin(result: LoadResult, context: PluginContext): Promise<Record<string, Record<string, unknown>>> {
  const chosen: Record<string, Record<string, unknown>> = {};
  const loadedInOrder = [...result.loaded, ...result.unbuilt].toSorted((a, b) => inBlockOrder(a.plugin) - inBlockOrder(b.plugin));
  for (const loaded of loadedInOrder) {
    const block = blockOf(loaded.plugin.concern);
    if (block !== null) chosen[block] = await setUpPlugin(loaded, block, context);
  }
  return chosen;
}

/**
 * Runs the steps of `plugin`'s `module` for its `block`, with what onboard knows in `context`, and says what they came to. @returns the settings the steps chose
 * A plugin's step never echoes a key: it stores one only when none is readable and a person is at the terminal, and says where it is, never what it is.
 */
async function setUpPlugin({ plugin, module }: LoadResult["unbuilt"][number], block: ProviderBlock, context: PluginContext): Promise<Record<string, unknown>> {
  const { options, planned, answered, providers, existing, pluginDependencies, dependencies } = context;
  const stepDependencies = { ...pluginDependencies, interactive: dependencies.interactive, answered, ask: dependencies.ask, askSecret: dependencies.askHidden, writeFile: dependencies.writeFile, platform: dependencies.platform, home: dependencies.home,
    agentOrgHome: agentOrgHome(dependencies.env, dependencies.home), flags: flagsOf(block, options, planned) };
  const answers = await runSteps(module.onboardSteps, settingsOfBlock(providers.blocks[block]), stepDependencies);
  sayPlugin({ plugin, answers, installed: installedWords(block, providers, existing) }, dependencies.say);
  return decidedBy(answers);
}

/**
 * Runs `steps` in order through `stepDependencies`, each given the block's `settings` as the steps before it left them.
 * A step that throws refuses onboard by its sentence: it asked for something that cannot be done, and nothing is written.
 * @param steps the steps of the plugin's module, in order
 * @param settings the block's settings before the first step
 * @param stepDependencies what the steps are run with
 */
async function runSteps(steps: readonly OnboardStep[], settings: PluginSettings, stepDependencies: OnboardStepDependencies): Promise<StepResult[]> {
  const answers: StepResult[] = [];
  let current = settings;
  for (const step of steps) {
    answers.push(await runStep(step, current, stepDependencies));
    current = { ...current, ...decidedBy(answers.slice(-1)) };
  }
  return answers;
}

/**
 * Runs one step, and refuses onboard by its sentence when the step throws.
 * @param step the step to run
 * @param settings the block's settings as the steps before it left them
 * @param stepDependencies what the step is run with
 */
async function runStep(step: OnboardStep, settings: PluginSettings, stepDependencies: OnboardStepDependencies): Promise<StepResult> {
  try {
    return await step.run(settings, stepDependencies);
  } catch (error) {
    throw new OnboardRefusalError(Error.isError(error) ? error.message : String(error));
  }
}

/**
 * The settings the `answers` decided, a later answer's over an earlier one's. A setting a step leaves `undefined` is one it has no opinion on, so the block keeps what it holds.
 */
function decidedBy(answers: readonly StepResult[]): Record<string, unknown> {
  return Object.fromEntries(answers.flatMap((answer) => Object.entries(answer.settings ?? {}).filter(([, value]) => value !== undefined)));
}

/**
 * The sentence under `--verbose` of what onboard did to a block's plugin: it installed it as the concern's, or the host file already names it.
 * @param block the provider block the plugin fills
 * @param providers the providers onboard will write
 * @param existing the blocks the host file already names
 */
function installedWords(block: ProviderBlock, providers: Providers, existing: Providers["blocks"]): string {
  const { provider } = providers.blocks[block];
  const label = CONCERN_LABEL[CONCERN_OF_BLOCK[block]];
  const held = existing[block];
  return held.from === "block" && held.provider === provider ? alreadyWords(provider, label, held) : `installed ${provider} as the ${label}`;
}

/**
 * Says each plugin the host file names that is installed and switched off, which onboard leaves off. It is not loaded, so its steps do not run.
 * @param providers the providers onboard will write
 * @param existing the blocks the host file already names
 * @param dependencies the session's dependencies
 */
function sayDisabled(providers: Providers, existing: Providers["blocks"], dependencies: Session): void {
  for (const block of PROVIDER_BLOCKS) sayIfSwitchedOff(providers.blocks[block].provider, existing[block], dependencies);
}

function sayIfSwitchedOff(provider: string, held: BlockReport, dependencies: Session): void {
  const plugin = dependencies.catalog().plugins.find(({ name }) => name === provider);
  if (plugin !== undefined && isSwitchedOff(held, provider)) dependencies.say.note(`${setUpWords(plugin)}: switched off; onboard leaves it off`);
}

/**
 * Says what a plugin's steps came to: a step with a `summary` is its own ✓ or ✗ line, one without says nothing when it passed (its detail shows under `--verbose`), and then the plugin's line in setup words: ✓ when every
 * step passed, else ✗ with the fix of the steps that said none of their own. A failing step that already drew its ✗ is not counted twice.
 * @param input the plugin, its steps' answers and what the block was before
 * @param input.plugin the plugin the steps belong to
 * @param input.answers what each step said
 * @param input.installed the sentence of what onboard did to the block
 * @param say where the lines are said
 */
function sayPlugin({ plugin, answers, installed }: PluginSayInput, say: OnboardOutput): void {
  say.detail(installed);
  sayEachStep(answers, say);
  const failing = answers.filter(({ ok }) => !ok);
  const words = setUpWords(plugin);
  if (failing.length === 0) return say.done(words);
  const unsaid = failing.filter(({ summary }) => summary === undefined);
  if (unsaid.length === 0) return say.failedAbove(words);
  say.failed(words, unsaid.map(({ detail }) => detail).filter((detail) => detail !== "").join("\n") || "Run `atomaut doctor` to see what is missing.");
}

/**
 * Says each step's own line: a step with a `summary` is a ✓ or ✗ line, and a step without one says its detail only when it passed.
 * @param answers what each step said
 * @param say where the lines are said
 */
function sayEachStep(answers: readonly StepResult[], say: OnboardOutput): void {
  for (const answer of answers) sayStep(answer, say);
}

/**
 * Says one step's line.
 * @param answer what the step said
 * @param say where the line is said
 */
function sayStep(answer: StepResult, say: OnboardOutput): void {
  if (answer.summary === undefined) {
    if (answer.ok) say.detail(answer.detail);
  } else if (answer.ok) say.done(answer.summary, answer.detail);
  else say.failed(answer.summary, answer.detail);
}

/**
 * The place of a plugin's block in the order onboard writes them: the tracker first.
 * @param plugin the plugin whose block is placed
 */
function inBlockOrder(plugin: CatalogPlugin): number {
  return PROVIDER_BLOCKS.indexOf(blockOf(plugin.concern) as ProviderBlock);
}

/**
 * Refuses onboard by name for each plugin the loader refused, unless only its `create` threw (a key that is not stored yet).
 * @param result what the loader loaded, built and refused
 */
function refuseRefusedPlugins(result: LoadResult): void {
  const unbuilt = new Set(result.unbuilt.map(({ plugin }) => plugin.name));
  const refused = result.refusals.filter(({ plugin }) => !unbuilt.has(plugin));
  if (refused.length > 0) throw new OnboardRefusalError(refused.map(({ plugin, concern, why }) => `the ${concern} plugin ${plugin} was refused: ${why}`).join("; "));
}

/**
 * The dependencies the plugins' steps run with: the machine's, the state folder, and the clones.
 * @param input the host file as an object and the clones
 * @param input.host the host file as an object
 * @param input.clones the repositories' clone paths
 * @param dependencies the session's dependencies
 */
function pluginDependenciesOf({ host, clones }: PluginDependencyInput, dependencies: Session): PluginDependencies {
  const stateDirectory = typeof host.stateDir === "string" ? host.stateDir : defaultStateDirectory(dependencies.home);
  return { env: dependencies.env, stateDir: stateDirectory, log: (line) => dependencies.say.note(line), fetch: (input, init) => dependencies.fetch(input, init),
    exec: dependencies.exec, execAsync: (file, commandArguments, options) => Promise.resolve(dependencies.exec(file, commandArguments, options)), readFile: dependencies.readFile, mode: realMode, probe: realProbe, messaging: messagingHelpers(), pick: "assigned", clones, policy: corePolicy(),
    publishing: publishingHelpers(), reviewing: gateHelpers(), rows: coreRowsHelpers, place: realPlace };
}
