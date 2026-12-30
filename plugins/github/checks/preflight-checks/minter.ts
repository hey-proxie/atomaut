import type { PluginDependencies } from "../../../../src/plugins/manifest.ts";
import type { OwnerInstallation } from "../../app-token/installation-reads.types.ts";
import { MINTER } from "../../wrapper/minter-answer.ts";
import type { App } from "../preflight-checks.types.ts";
import type { MinterQuestion } from "./minter.types.ts";

/** THE APP'S KEY IS READ BY THE MINTER ALONE (`app-token.ts`, run as a program), never in this process. */

export const SCHEDULER = "scheduler";

/** How long one run of the minter may take. */
const MINTER_MS = 30_000;

/** Where the scheduler App `app` is installed on the organisation `login`, asked of the minter run through `dependencies`. */
export async function installationOn(login: string, app: App, dependencies: PluginDependencies): Promise<OwnerInstallation> {
  return JSON.parse(await askMinter(dependencies, { app, args: ["installation", SCHEDULER, login] })) as OwnerInstallation;
}

/** What the minter, run through `dependencies`, prints when asked a question: its `args` about its `app`, with its `environment` laid over the App's own. THROWS with the first line it printed when it fails. */
export async function askMinter(dependencies: PluginDependencies, { app, args, env: environment = {} }: MinterQuestion): Promise<string> {
  const result = await dependencies.execAsync(dependencies.env.A11Y_APP_NODE ?? "node", [MINTER, ...args], { timeoutMs: MINTER_MS,
    env: { A11Y_APP_ID: app.appId, A11Y_APP_KEY_PATH: app.keyPath, A11Y_APP_INSTALLATION_ID: "", ...environment } });
  if (result.status === 0) return result.stdout;
  throw new Error(result.stderr.split("\n").find((line) => line.trim() !== "") ?? `the minter exited ${result.status}`);
}
