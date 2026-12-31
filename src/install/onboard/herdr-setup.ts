/**
 * Puts herdr in place for onboard, then the agent integrations herdr knows and the web terminal plugin: herdr runs every worker's terminal, so nothing that needs it is set up without it.
 */
import { delimiter, dirname, join } from "node:path";

import { handInstallCommand, herdrInstallDirectory, HerdrInstallRefusalError, TOOL_HERDR_VERSION } from "../herdr/herdr-install.ts";
import { wantedIntegrations } from "../herdr/herdr-integrations-wanted.ts";
import { type HerdrIntegration, integrationInstallCommand } from "../herdr-upkeep/integrations.ts";
import { pluginRoot, TERMINAL_PLUGIN } from "../terminal.ts";
import type { InstalledHerdr, IntegrationOutcome, StepStyle } from "./herdr-setup.types.ts";
import { onboardOutput } from "./onboard-output.ts";
import { firstLine } from "./program-lines.ts";
import { OnboardRefusalError } from "./run-inputs.ts";
import type { HerdrStepDependencies, OnboardDependencies, Session } from "./run-inputs.types.ts";

/**
 * The words of the PATH line install.sh prints for its own directory, for herdr's.
 * @param directory the folder that is not on PATH
 */
const pathNote = (directory: string): string => `${directory} is not on your PATH. Add this line to your shell's rc file (~/.zshrc or ~/.bashrc), then open a new terminal:\n  export PATH="${directory}:$PATH"`;

/** How far onboard got when the herdr step stopped it. */
const NOTHING_YET = "before anything was written or started";

/** What a person calls each agent herdr has an integration for. */
const INTEGRATION_WORDS: Readonly<Record<HerdrIntegration, string>> = { claude: "Claude", codex: "Codex", opencode: "OpenCode" };

/** How a person lists `words`: "Claude", "Claude and Codex", "Claude, Codex and OpenCode". */
const joinWords = (words: readonly string[]): string =>
  words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

/**
 * Onboard's herdr step on its own (HEY-19), the very `ensureHerdr` that `onboard()` runs first, speaking through `onboardOutput` over `deps.out` as onboard does.
 * @param dependencies what the step reads of the machine, and `out`, where it says its lines
 * @param options the output's style
 * @param options.color draw ✓ and ✗ in colour
 * @param options.verbose show the detail lines (`at <path>`)
 * @throws OnboardRefusalError after the ✗ line and the hand command, when herdr cannot be put in place
 */
export async function herdrStep(dependencies: Omit<HerdrStepDependencies, "say"> & Pick<OnboardDependencies, "out">, { color, verbose }: StepStyle): Promise<void> {
  await ensureHerdr({ ...dependencies, say: onboardOutput(dependencies.out, { verbose, color }) });
}

/**
 * herdr, the first step: when it is not on PATH, install the version this release pins, and say so in one line. It runs before the profile, the clones, the plugin steps and every write, since
 * the terminal, the integrations and the services all call herdr. A herdr at another version is left alone: replacing it ends live panes, so doctor warns and a person applies the pinned step.
 * A herdr already in the install dir is not replaced, since it may be newer or running: its directory goes on PATH instead.
 * @param dependencies the herdr step's dependencies
 */
export async function ensureHerdr(dependencies: HerdrStepDependencies): Promise<void> {
  if (dependencies.which("herdr") !== null) return;
  const there = join(herdrInstallDirectory(dependencies.env, dependencies.home), "herdr");
  const installed = dependencies.exists(there) ? { path: there, version: null } : await installOrRefuse(dependencies);
  const directory = dirname(installed.path);
  const onPath = (dependencies.env.PATH ?? "").split(delimiter).includes(directory);
  if (!onPath) dependencies.putOnPath(directory);
  if (dependencies.which("herdr") === null) refuseWithoutHerdr(`${installed.path} is there, but \`herdr\` is still not found on PATH`, NOTHING_YET, dependencies);
  if (installed.version !== null) dependencies.say.done(`Installed herdr v${installed.version}`, `at ${installed.path}`);
  if (!onPath) dependencies.say.note(pathNote(directory));
}

/**
 * Install the pinned herdr, or stop onboard with the reason and the hand command. A failure that is not a refusal is a bug, and is not dressed as one.
 * @param dependencies what the herdr step reads of the machine
 */
async function installOrRefuse(dependencies: HerdrStepDependencies): Promise<InstalledHerdr> {
  try {
    return await dependencies.installHerdr();
  } catch (error) {
    if (!(error instanceof HerdrInstallRefusalError)) throw error;
    return refuseWithoutHerdr(error.message, NOTHING_YET, dependencies);
  }
}

/**
 * Stop onboard because herdr is not here: a ✗ line with why and the exact command to run by hand, then a refusal that says how far onboard got (`stopped`). herdr runs every
 * worker's terminal, so nothing that needs it is set up or started without it.
 * @param why why herdr is not here
 * @param stopped how far onboard got
 * @param dependencies what the line reads of the machine, and where it is said
 */
export function refuseWithoutHerdr(why: string, stopped: string, dependencies: Pick<HerdrStepDependencies, "platform" | "arch" | "env" | "say">): never {
  const command = handInstallCommand(dependencies.platform, dependencies.arch, dependencies.env);
  dependencies.say.failed(`herdr was not installed: ${why}`, `Run this, then run \`atomaut onboard\` again:\n${command}`);
  throw new OnboardRefusalError(`stopped at herdr, ${stopped}`);
}

/**
 * Install herdr's `claude` and `codex` integrations, and `opencode` where the machine has opencode, on every machine from the first run, whatever the profile or flags (`--no-terminal` does not skip them): they are how herdr knows each
 * agent's state and resumes its session, and the board reads agent status from herdr. One line each. A failure is said with its reason and the command to run, and does not fail onboard: `doctor`
 * fails the row until it is installed, as it does for onboard's other optional steps.
 * @param dependencies the session's dependencies
 */
export function setUpHerdrIntegrations(dependencies: Session): void {
  const results = wantedIntegrations(dependencies).map((name) => ({ name, ...installIntegration(name, dependencies) }));
  const working = results.filter(({ failure }) => failure === null);
  if (working.length > 0) dependencies.say.done(`herdr knows ${joinWords(working.map(({ name }) => INTEGRATION_WORDS[name]))}`, ...working.map(({ done }) => done));
  for (const { name, failure } of results) if (failure !== null) dependencies.say.failed(`herdr does not know ${INTEGRATION_WORDS[name]} yet`, failure);
}

/**
 * What installing one integration did: the sentence for `--verbose` when it installed, or why it did not and the command to run.
 * @param name the integration to install
 * @param dependencies the session's dependencies
 */
function installIntegration(name: HerdrIntegration, dependencies: Session): IntegrationOutcome {
  const command = integrationInstallCommand(name);
  if (dependencies.which("herdr") === null) return { done: "", failure: `herdr is not on PATH. Run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, then run \`${command}\`.` };
  const result = dependencies.run("herdr", ["integration", "install", name]);
  return result.status === 0 ? { done: `installed herdr's ${name} integration`, failure: null } : { done: "", failure: `${firstLine(result)}. Run \`${command}\`.` };
}

/**
 * Install bun and herdr web ui when they are missing. @returns whether the terminal service can run. A step that fails is said, with why,
 * and answers false: the web terminal is a convenience, and an install without it still runs tickets.
 * @param dependencies the session's dependencies
 */
export async function isTerminalSetUp(dependencies: Session): Promise<boolean> {
  try {
    dependencies.say.done("Worker terminal installed", ...(await installTerminal(dependencies)));
    return true;
  } catch (error) {
    dependencies.say.failed("Worker terminal not set up", `${(error as Error).message}. The board shows no terminal link until it is; fix that, then run \`atomaut onboard\` again.`);
    return false;
  }
}

/**
 * Installs what is missing of bun and the web terminal's plugin through `dependencies`.
 * @param dependencies the session's dependencies
 * @returns what it installed, for `--verbose`
 */
async function installTerminal(dependencies: Session): Promise<string[]> {
  const bun = await dependencies.ensureBun();
  const ofBun = bun.installed ? [`installed bun at ${bun.path}, for the web terminal`] : [];
  if (pluginRoot(dependencies.herdrPlugins()) !== null) return ofBun;
  return [...ofBun, installWebTerminal(bun.path, dependencies)];
}

/**
 * Installs the herdr web terminal plugin at its newest release tag, never the default branch: an install with no `--ref` pins a commit of the branch, which nothing then moves. A tag that cannot be read fails this step.
 * The plugin's build runs `bun install`, so bun's directory leads the PATH it runs with.
 * @param bunPath the path of the bun this machine runs
 * @param dependencies the session's dependencies
 * @returns what was installed, for `--verbose`
 */
function installWebTerminal(bunPath: string, dependencies: Session): string {
  const bunDirectory = bunPath.slice(0, bunPath.lastIndexOf("/"));
  const tag = dependencies.newestPluginTag(TERMINAL_PLUGIN);
  const command = `herdr plugin install ${TERMINAL_PLUGIN} --ref ${tag} --yes`;
  const installed = dependencies.run("herdr", ["plugin", "install", TERMINAL_PLUGIN, "--ref", tag, "--yes"], { PATH: `${bunDirectory}:${dependencies.env.PATH ?? "/usr/bin:/bin"}` });
  if (installed.status !== 0) throw new OnboardRefusalError(`\`${command}\` failed: ${firstLine(installed)}`);
  if (pluginRoot(dependencies.herdrPlugins()) === null) throw new OnboardRefusalError(`herdr installed ${TERMINAL_PLUGIN}, but its plugins.json does not list it`);
  return `installed the herdr plugin ${TERMINAL_PLUGIN} ${tag}, the web terminal`;
}
