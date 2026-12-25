import { isAbsolute, join } from "node:path";
import type { PluginDeps as PluginDependencies } from "../../src/plugins/manifest.ts";
import { accountRunner } from "./gh.ts";
import type { EnsuredAccount, ReviewerApp, KeyCopy } from "./onboard.types.ts";
import { ensureStackExtension, installCommand, STACK_EXTENSION, isStackRequired, workerAccount } from "./stack/stack-extension.ts";
import type { Account, StackExtension } from "./stack/stack-extension.types.ts";
import type { StepResult, PluginSettings, OnboardStep } from "../../src/plugins/manifest.types.ts";

/**
 * What onboard says of the extension, whatever the install did. The extension serves stacked pull requests only, so a failure is said with its reason and the command to run by hand, and is never thrown: doctor fails on it until it is there.
 * @param stack the extension's state after the install
 * @param account the workers' account the extension is installed for
 */
function line(stack: StackExtension, account: Account): string {
  if (stack.state === "present") return `the ${STACK_EXTENSION} extension is installed (${stack.version}), which a worker links a stacked pull request with`;
  if (stack.state === "installed") return `installed the ${STACK_EXTENSION} extension (${stack.version}), which a worker links a stacked pull request with`;
  return `could not install the ${STACK_EXTENSION} extension: ${stack.reason}. Run \`${installCommand(account)}\` by hand, then \`atomaut doctor\`.`;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const expandHome = (path: string, home: string): string => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path);

/**
 * The reviewer's identity the host file already holds, when its key is readable: nothing more is asked of a host that has it.
 * @param settings the plugin's settings, which hold the host file's identities
 * @param dependencies the `mode` that reads the key's file
 */
function heldReviewer(settings: PluginSettings, dependencies: Pick<PluginDependencies, "mode">): Record<string, unknown> | null {
  const current = isObject(settings.identity) && isObject(settings.identity.reviewer) ? settings.identity.reviewer : null;
  return current !== null && typeof current.keyPath === "string" && dependencies.mode(current.keyPath) !== null ? current : null;
}

/**
 * The reviewer App's key: the identity the host file holds when its key is readable, else the App the profile names with its key copied to `<ATOMAUT_HOME>/apps/<slug>.pem` (mode 600). The key's path is
 * asked for, and its text is never printed. A key that cannot be asked for or read is a refusal: the step THROWS, and onboard refuses by that sentence.
 */
const APP_KEY_STEP: OnboardStep = {
  name: "App keys",
  explain: "Copies the reviewer App's private key into <ATOMAUT_HOME>/apps/<slug>.pem (mode 600), asking for the path of the downloaded .pem file, and names it in the host file's identity setting. Skipped where the host file's key is readable or the profile names no App.",
  async run(settings, dependencies): Promise<StepResult> {
    const app = dependencies.flags.reviewerApp as ReviewerApp | undefined;
    if (app === undefined || heldReviewer(settings, dependencies) !== null) return { ok: true, detail: "" };
    if (!dependencies.interactive) return keyNotSet(app.slug);
    const reply = await dependencies.ask(`Path to the downloaded private key (.pem) of the reviewer App ${app.slug}, or an empty line to add it later: `);
    const answer = reply.trim();
    if (answer === "") return { ok: true, detail: "" };
    return copyAppKey({ app, answer, settings, dependencies: dependencies });
  },
};

function keyNotSet(slug: string): StepResult {
  return { ok: false, detail: `NO reviewer App key is set for ${slug}. Run \`atomaut onboard --profile <name>\` at a terminal, which asks for the path of the App's downloaded .pem file.`, summary: "Reviewer App key is not set" };
}


function copyAppKey({ app, answer, settings, dependencies }: KeyCopy): StepResult {
  const source = expandHome(answer, dependencies.home);
  if (!isAbsolute(source)) throw new Error("the reviewer App's key must be an absolute path");
  const key = readAppKey(dependencies, source);
  const keyPath = join(dependencies.agentOrgHome, "apps", `${app.slug}.pem`);
  dependencies.writeFile(keyPath, key);
  const identity = isObject(settings.identity) ? settings.identity : {};
  return { ok: true, detail: `copied the reviewer App's key to ${keyPath}, mode 600; its text is not shown`, summary: "Reviewer App key copied",
    settings: { identity: { ...identity, reviewer: { mode: "github-apps", slug: app.slug, appId: app.appId, installationId: app.installationId, keyPath } } } };
}

/**
 * The text of the key at `source`, read with `dependencies`. THROWS, saying where, when it cannot be read.
 * @param dependencies the seam the key's file is read through
 * @param source the path of the key
 */
function readAppKey(dependencies: Pick<PluginDependencies, "readFile">, source: string): string {
  try {
    return dependencies.readFile(source);
  } catch {
    throw new Error(`the reviewer App's key cannot be read at ${source}`);
  }
}

/**
 * Each step's `summary` is its line in a person's words; the `detail` is the internal sentence, shown under `--verbose` or as the fix.
 */
export const ONBOARD_STEPS: readonly OnboardStep[] = [{
  name: "gh stack extension",
  explain: `Installs ${STACK_EXTENSION} for the workers' account when it is missing, which a worker links a stacked pull request with. Skipped when the stack setting is false.`,
  async run(settings, dependencies): Promise<StepResult> {
    if (!isStackRequired(settings)) return { ok: true, detail: "" };
    const { stack, account } = ensured(settings, dependencies);
    return stack.state === "failed" ? { ok: false, detail: line(stack, account), summary: "GitHub stacked pull requests are not set up" }
      : { ok: true, detail: line(stack, account), summary: "GitHub stacked pull requests ready" };
  },
}, APP_KEY_STEP];

/**
 * What `atomaut update` keeps true: the extension is present on every run, whatever the `stack` setting says. Said when it was installed, and as an
 * error when it is missing and could not be installed; a present one says nothing. Never throws.
 * @param settings the plugin's settings, which hold the `stack` setting and the workers' account
 * @param dependencies the functions that run `gh` and read the environment
 */
export function keep(settings: PluginSettings, dependencies: PluginDependencies): readonly StepResult[] {
  const { stack } = ensured(settings, dependencies);
  if (stack.state === "installed") return [{ ok: true, detail: `installed the ${STACK_EXTENSION} extension (${stack.version})` }];
  if (stack.state === "failed") return [{ ok: false, detail: `the ${STACK_EXTENSION} extension is missing and could not be installed: ${stack.reason}` }];
  return [];
}

/**
 * The extension, ensured for the workers' account: what `keep` runs at every update, onboard's step and the stacking row's repair.
 * @param settings the plugin's settings, which hold the workers' account
 * @param dependencies the functions that run `gh` and read the environment
 */
export function ensured(settings: PluginSettings, dependencies: Pick<PluginDependencies, "exec" | "env">): EnsuredAccount {
  const account = workerAccount(settings.gh, dependencies.env);
  return { stack: ensureStackExtension(accountRunner(dependencies, account)), account };
}
