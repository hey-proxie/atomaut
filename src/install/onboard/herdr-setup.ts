/**
 * Puts herdr in place for onboard, then the agent integrations herdr knows and the web terminal plugin: herdr runs every worker's terminal, so nothing that needs it is set up without it.
 */
import { delimiter, dirname, join } from "node:path";
import { handInstallCommand, HerdrInstallRefusal, herdrInstallDirectory, TOOL_HERDR_VERSION } from "../herdr/herdr-install.ts";
import { type HerdrIntegration, integrationInstallCommand } from "../herdr-upkeep.ts";
import { wantedIntegrations } from "../herdr/herdr-integrations-wanted.ts";
import { onboardOutput } from "./onboard-output.ts";
import { pluginRoot, TERMINAL_PLUGIN } from "../terminal.ts";
import { firstLine } from "./program-lines.ts";
import { type HerdrStepDeps, type OnboardDeps, OnboardRefusal, type Session } from "./run-inputs.ts";

/**
 * The words of the PATH line install.sh prints for its own directory, for herdr's.
 * @param dir the folder that is not on PATH
 */
const pathNote = (dir: string): string => `${dir} is not on your PATH. Add this line to your shell's rc file (~/.zshrc or ~/.bashrc), then open a new terminal:\n  export PATH="${dir}:$PATH"`;

/** How far onboard got when the herdr step stopped it. */
const NOTHING_YET = "before anything was written or started";

/** What a person calls each agent herdr has an integration for. */
const INTEGRATION_WORDS: Readonly<Record<HerdrIntegration, string>> = { claude: "Claude", codex: "Codex", opencode: "OpenCode" };

/** How a person lists `words`: "Claude", "Claude and Codex", "Claude, Codex and OpenCode". */
const joinWords = (words: readonly string[]): string =>
  words.length < 3 ? words.join(" and ") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

/**
 * Onboard's herdr step on its own (HEY-19), the very `ensureHerdr` that `onboard()` runs first, speaking through `onboardOutput` over `deps.out` as onboard does.
 * @param deps what the step reads of the machine, and `out`, where it says its lines
 * @param options the output's style
 * @param options.color draw ✓ and ✗ in colour
 * @param options.verbose show the detail lines (`at <path>`)
 * @throws OnboardRefusal after the ✗ line and the hand command, when herdr cannot be put in place
 */
export async function herdrStep(deps: Omit<HerdrStepDeps, "say"> & Pick<OnboardDeps, "out">, { color, verbose }: Readonly<{ color: boolean; verbose: boolean }>): Promise<void> {
  await ensureHerdr({ ...deps, say: onboardOutput(deps.out, { verbose, color }) });
}

/**
 * herdr, the first step: when it is not on PATH, install the version this release pins, and say so in one line. It runs before the profile, the clones, the plugin steps and every write, since
 * the terminal, the integrations and the services all call herdr. A herdr at another version is left alone: replacing it ends live panes, so doctor warns and a person applies the pinned step.
 * A herdr already in the install dir is not replaced, since it may be newer or running: its directory goes on PATH instead.
 * @param deps the herdr step's dependencies
 */
export async function ensureHerdr(deps: HerdrStepDeps): Promise<void> {
  if (deps.which("herdr") !== null) return;
  const there = join(herdrInstallDirectory(deps.env, deps.home), "herdr");
  const installed = deps.exists(there) ? { path: there, version: null } : await installOrRefuse(deps);
  const dir = dirname(installed.path);
  const onPath = (deps.env.PATH ?? "").split(delimiter).includes(dir);
  if (!onPath) deps.putOnPath(dir);
  if (deps.which("herdr") === null) refuseWithoutHerdr(`${installed.path} is there, but \`herdr\` is still not found on PATH`, NOTHING_YET, deps);
  if (installed.version !== null) deps.say.done(`Installed herdr v${installed.version}`, `at ${installed.path}`);
  if (!onPath) deps.say.note(pathNote(dir));
}

/**
 * Install the pinned herdr, or stop onboard with the reason and the hand command. A failure that is not a refusal is a bug, and is not dressed as one.
 * @param deps what the herdr step reads of the machine
 */
async function installOrRefuse(deps: HerdrStepDeps): Promise<{ path: string; version: string }> {
  try {
    return await deps.installHerdr();
  } catch (err) {
    if (!(err instanceof HerdrInstallRefusal)) throw err;
    return refuseWithoutHerdr(err.message, NOTHING_YET, deps);
  }
}

/**
 * Stop onboard because herdr is not here: a ✗ line with why and the exact command to run by hand, then a refusal that says how far onboard got (`stopped`). herdr runs every
 * worker's terminal, so nothing that needs it is set up or started without it.
 * @param why why herdr is not here
 * @param stopped how far onboard got
 * @param deps what the line reads of the machine, and where it is said
 */
export function refuseWithoutHerdr(why: string, stopped: string, deps: Pick<HerdrStepDeps, "platform" | "arch" | "env" | "say">): never {
  const command = handInstallCommand(deps.platform, deps.arch, deps.env);
  deps.say.failed(`herdr was not installed: ${why}`, `Run this, then run \`atomaut onboard\` again:\n${command}`);
  throw new OnboardRefusal(`stopped at herdr, ${stopped}`);
}

/**
 * Install herdr's `claude` and `codex` integrations, and `opencode` where the machine has opencode, on every machine from the first run, whatever the profile or flags (`--no-terminal` does not skip them): they are how herdr knows each
 * agent's state and resumes its session, and the board reads agent status from herdr. One line each. A failure is said with its reason and the command to run, and does not fail onboard: `doctor`
 * fails the row until it is installed, as it does for onboard's other optional steps.
 * @param deps the session's dependencies
 */
export function setUpHerdrIntegrations(deps: Session): void {
  const results = wantedIntegrations(deps).map((name) => ({ name, ...installIntegration(name, deps) }));
  const working = results.filter(({ failure }) => failure === null);
  if (working.length > 0) deps.say.done(`herdr knows ${joinWords(working.map(({ name }) => INTEGRATION_WORDS[name]))}`, ...working.map(({ done }) => done));
  for (const { name, failure } of results) if (failure !== null) deps.say.failed(`herdr does not know ${INTEGRATION_WORDS[name]} yet`, failure);
}

/**
 * What installing one integration did: the sentence for `--verbose` when it installed, or why it did not and the command to run.
 * @param name the integration to install
 * @param deps the session's dependencies
 */
function installIntegration(name: HerdrIntegration, deps: Session): Readonly<{ done: string; failure: string | null }> {
  const command = integrationInstallCommand(name);
  if (deps.which("herdr") === null) return { done: "", failure: `herdr is not on PATH. Run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, then run \`${command}\`.` };
  const result = deps.run("herdr", ["integration", "install", name]);
  return result.status === 0 ? { done: `installed herdr's ${name} integration`, failure: null } : { done: "", failure: `${firstLine(result)}. Run \`${command}\`.` };
}

/**
 * Install bun and herdr web ui when they are missing. @returns whether the terminal service can run. A step that fails is said, with why,
 * and answers false: the web terminal is a convenience, and an install without it still runs tickets.
 * @param deps the session's dependencies
 */
export async function setUpTerminal(deps: Session): Promise<boolean> {
  try {
    deps.say.done("Worker terminal installed", ...(await installTerminal(deps)));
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

/**
 * Installs the herdr web terminal plugin at its newest release tag, never the default branch: an install with no `--ref` pins a commit of the branch, which nothing then moves. A tag that cannot be read fails this step.
 * The plugin's build runs `bun install`, so bun's directory leads the PATH it runs with.
 * @param bunPath the path of the bun this machine runs
 * @param deps the session's dependencies
 * @returns what was installed, for `--verbose`
 */
function installWebTerminal(bunPath: string, deps: Session): string {
  const bunDir = bunPath.slice(0, bunPath.lastIndexOf("/"));
  const tag = deps.newestPluginTag(TERMINAL_PLUGIN);
  const command = `herdr plugin install ${TERMINAL_PLUGIN} --ref ${tag} --yes`;
  const installed = deps.run("herdr", ["plugin", "install", TERMINAL_PLUGIN, "--ref", tag, "--yes"], { PATH: `${bunDir}:${deps.env.PATH ?? "/usr/bin:/bin"}` });
  if (installed.status !== 0) throw new OnboardRefusal(`\`${command}\` failed: ${firstLine(installed)}`);
  if (pluginRoot(deps.herdrPlugins()) === null) throw new OnboardRefusal(`herdr installed ${TERMINAL_PLUGIN}, but its plugins.json does not list it`);
  return `installed the herdr plugin ${TERMINAL_PLUGIN} ${tag}, the web terminal`;
}
