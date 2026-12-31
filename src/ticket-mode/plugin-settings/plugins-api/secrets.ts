// @ts-check
/** module: storing a plugin's secret */

/**
 * A secret is taken, never given: the answer holds no secret, a secret being a command that sets it or a write-only field with the place it is stored. A refusal from storing is scrubbed of the value before it leaves, and the checks
 * come back from `plugins/health-report/health-read.ts` already scrubbed of every stored secret.
 */
import { spawn } from "node:child_process";
import { homedir } from "node:os";

import { agentOrgHome } from "../../../install/paths.ts";
import type { Catalog } from "../../../plugins/manifest.types.ts";
import type { Json } from "../../board-routes/local-http.types.ts";
import { SecretRefusalError, secretRequestOf, storeSecret, withoutValue } from "../../settings-view/secrets.ts";
import type { SecretDependencies, SecretRequest, Stored } from "../../settings-view/secrets.types.ts";
import type { PluginsSeam } from "../plugins-api.types.ts";
import type { Page } from "./page-setup.ts";
import { messageOf } from "./page-setup.ts";

/** How long `security` may take: a locked Keychain that waits on a prompt nobody sees is stopped, and the page says why. */
const SECURITY_MS = 30_000;

/**
 * `security -i` with `input` on its standard input: the value is never an argument of a process. Asynchronous, so the instance answers other requests meanwhile.
 * @param input the commands `security -i` reads, the value among them
 */
const runSecurity: SecretDependencies["security"] = (input) => new Promise((done) => {
  const child = spawn("security", ["-i"], { stdio: ["pipe", "pipe", "pipe"], timeout: SECURITY_MS });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
  child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  child.on("error", (error) => done({ status: null, stdout, stderr: error.message }));
  child.on("close", (status, signal) => done({ status, stdout, stderr: signal === null ? stderr : `it did not answer within ${SECURITY_MS / 1000} s (is the Keychain locked?)` }));
  child.stdin.end(input);
});

export async function saveSecret(page: Page, body: Json): Promise<Stored> {
  return storeScrubbed(secretRequestOf(body), secretDependenciesOf(page.hostPath, page.catalog, page.seam));
}

/**
 * Stores the secret; a refusal, whatever said it, leaves with the value scrubbed out.
 * @param request the secret the page sent
 * @param dependencies where and how the secret is stored
 */
async function storeScrubbed(request: SecretRequest, dependencies: SecretDependencies): Promise<Stored> {
  try {
    const stored = await storeSecret(request, dependencies);
    return { ...stored, said: withoutValue(request.value)(stored.said) };
  } catch (error) {
    throw new SecretRefusalError(withoutValue(request.value)(messageOf(error)));
  }
}

/**
 * What a secret is stored through: this machine's home, platform, user and `security`, unless the seam names a test's own.
 * @param hostPath the host file's path
 * @param catalog the catalog the host file is read against
 * @param seam the seam the page was made with
 */
function secretDependenciesOf(hostPath: string, catalog: Catalog, seam: PluginsSeam): SecretDependencies {
  const own = seam.secrets ?? {};
  return { hostPath, projectPath: seam.projectPath, catalog, outgoing: seam.outgoing, home: own.home ?? homedir(), agentOrgHome: own.agentOrgHome ?? agentOrgHome(),
    platform: own.platform ?? process.platform, user: own.user ?? process.env.USER, uid: own.uid ?? process.getuid?.() ?? -1, security: own.security ?? runSecurity };
}
