// @ts-check
import { readFileSync } from "node:fs";

import { hostConfigPath } from "../../host/host-config.ts";
import { attempt } from "../../lib/attempt.ts";
import { providersOfText } from "../../ticket-mode/providers/providers.ts";
import { activatePlugins, realPluginDependencies } from "../active.ts";
import { gateHelpers } from "../handed-to-plugins/reviewing-gate.ts";
import { defaultCatalog } from "../registry.ts";

/**
 * Activates the code host the host file names, for this process. REFUSES, by name, a plugin the loader refuses.
 * Host commands and the start-up check reach the code host from functions that tests call with fixtures, so no deps chain carries it. Only the code host is built, so no tracker's key is read for a wrapper.
 * @param environment the environment the host config path is read from
 */
export async function activateCodeHost(environment: NodeJS.ProcessEnv = process.env): Promise<void> {
  const read = attempt(() => readFileSync(hostConfigPath({ env: environment }), "utf8"));
  await activatePlugins(providersOfText(read.ok ? read.value : null), defaultCatalog(), { deps: realPluginDependencies({ reviewing: gateHelpers(), env: environment, stateDir: "", pick: "assigned" }), blocks: ["codeHost"] });
}
