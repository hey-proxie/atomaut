/** The step that decides where the key is read from: a flag, the tracker block, or the OS's place. */

import { isAbsolute, join } from "node:path";

import type { OnboardStep, OnboardStepDependencies, PluginSettings, StepResult } from "../../../src/plugins/manifest/module.types.ts";
import type { KeySource } from "../index.types.ts";
import { DEFAULT_KEYCHAIN_SERVICE, keySource } from "../key.ts";

const expandHome = (path: string, home: string): string => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path);

/**
 * Where the OS keeps the Linear key when no one names it: the Keychain on a Mac, a mode-600 file elsewhere.
 * @param dependencies the platform and the agent-org home folder that decide the place
 */
const fallbackSource = (dependencies: OnboardStepDependencies): KeySource => (dependencies.platform === "darwin" ? { keychain: DEFAULT_KEYCHAIN_SERVICE } : { path: join(dependencies.agentOrgHome, "linear.key") });

/**
 * The key source the block now names: a flag outright, else the block's own value, else the OS's place. Nobody is asked where: a different place is an advanced option, named by a flag or the block.
 * @param settings the tracker block's settings as the earlier steps left them
 * @param dependencies the step's platform, flags and home folders
 */
function sourceOf(settings: PluginSettings, dependencies: OnboardStepDependencies): KeySource {
  return flagged(dependencies) ?? (settings.key === undefined ? fallbackSource(dependencies) : keySource(settings.key));
}

/**
 * The key source a flag names, or undefined when none does. REFUSES both flags, and a key file that is not an absolute path.
 * @param dependencies the step's flags and home folder
 */
function flagged(dependencies: OnboardStepDependencies): KeySource | undefined {
  const { keychain, keyFile } = dependencies.flags;
  if (keychain !== undefined && keyFile !== undefined) throw new Error("give --linear-keychain or --linear-key-file, not both");
  if (typeof keychain === "string") return { keychain: keychainService(keychain) };
  if (typeof keyFile === "string") return keyFileSource(keyFile, dependencies.home);
  return undefined;
}

/**
 * The file `keyFile` names, with `~` read as `home`. REFUSES a path that is not absolute.
 * @param keyFile the key file path the flag gives, which may start with `~`
 * @param home the person's home folder, which `~` stands for
 */
function keyFileSource(keyFile: string, home: string): KeySource {
  const path = expandHome(keyFile, home);
  if (!isAbsolute(path)) throw new Error("--linear-key-file must be an absolute path");
  return { path };
}

/**
 * A Keychain service name is printed in a command to paste, so it is held to characters a shell reads as they are.
 * @param name the Keychain service name the flag gives
 */
function keychainService(name: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`\`${name}\` is not a Keychain service name: use letters, digits, \`.\`, \`_\` and \`-\``);
  return name;
}

/** The step that decides where the key is read from. It writes the `key` setting. */
export const keyLocation: OnboardStep = {
  name: "key location",
  explain: "Where Linear's personal API key is read from: the macOS Keychain on a Mac, a mode-600 file elsewhere, or the place a flag or the tracker block names.",
  async run(settings, dependencies): Promise<StepResult> {
    return { ok: true, detail: "", settings: { key: sourceOf(settings, dependencies) } };
  },
};
