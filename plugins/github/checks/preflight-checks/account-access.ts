import type { PluginDependencies } from "../../../../src/plugins/manifest.ts";
import type { PluginSettings } from "../../../../src/plugins/manifest/module.types.ts";
import { asyncGhRunner } from "../../gh.ts";
import type { AsyncGh } from "../../index.types.ts";
import { workerAccount } from "../../stack/stack-extension.ts";
import type { Asking } from "../preflight-checks.types.ts";

/** The `gh` of the workers' account that `settings` name, run through `deps` and kept from a routing wrapper's App. */
export const accountRunnerOf = ({ settings, deps }: Asking): AsyncGh => asyncGhRunner(deps, { environment: { ...workerAccount(settings.gh, deps.env), A11Y_APP_ROLES: "" } });

/** What a person grants the workers' account of `settings` (in the environment of `dependencies`) to reach the projects of `login`. */
export function accountGrant(login: string, settings: PluginSettings, dependencies: PluginDependencies): string {
  const { GH_CONFIG_DIR: directory } = workerAccount(settings.gh, dependencies.env);
  const command = `${directory === undefined ? "" : `GH_CONFIG_DIR=${directory} `}gh auth refresh -s project`;
  return `give the gh account access to the projects of ${login} (\`${command}\`), then run \`atomaut doctor --fix\``;
}
