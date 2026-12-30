import { readFileSync } from "node:fs";

import type { AppTokenDependencies } from "./cached-token.types.ts";
import { REQUEST_TIMEOUT_MS } from "./github-api.ts";
import { installationGrant, ownerInstallation, repositoriesWithoutInstallation } from "./installation-reads.ts";
import type { AsTheApp, InstallationGrant } from "./installation-reads.types.ts";
import { readPrivateKey } from "./jwt.ts";
import type { AppIdentity } from "./jwt.types.ts";
import type { AnswerRun, AppAsk, MinterQuery } from "./query-commands.types.ts";
import { GITHUB_ROLES } from "./roles.ts";

/**
 * `node app-token.ts permissions <role>`: print the permissions of the role's App installation as JSON (`{ "permissions": {...}, "appSlug": ..., "htmlUrl": ... }`) and exit 0, or say why not on stderr and exit 1 (A11-172).
 * `argv` holds the role. It takes the same environment `environment` as a mint and needs no cache directory, since it mints no token. Run as a program so the key is read here (through `dependencies`) and never in doctor's process.
 */
export async function permissionsMain(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies): Promise<number> {
  return queryMain({ mode: "permissions", role: argv[0], env: environment, needs: null }, (app) => readGrant(app, dependencies));
}

/**
 * `node app-token.ts installation <role> <organisation>`, both in `argv`: print where the role's App is installed on the organisation, as JSON ({@link OwnerInstallation}), and exit 0, or say why not on stderr and
 * exit 1 (HEY-8). `environment` and `dependencies` are {@link permissionsMain}'s.
 */
export async function ownerInstallationMain(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies): Promise<number> {
  const [role, owner] = argv;
  return queryMain({ mode: "installation", role, env: environment, needs: owner === undefined ? "<organisation>" : null }, (app) => ownerInstallation({ ...signedBy(app, dependencies), owner }));
}

/**
 * `node app-token.ts installed <role> <owner/name>...`, all in `argv`: print which of the repositories the role's App is not installed on, as JSON ({@link RepositoryInstallations}), and exit 0, or say why not on
 * stderr and exit 1 (HEY-8). `environment` and `dependencies` are {@link permissionsMain}'s.
 */
export async function installedMain(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies): Promise<number> {
  const [role, ...repos] = argv;
  return queryMain({ mode: "installed", role, env: environment, needs: repos.length === 0 ? "<owner/name>..." : null }, (app) => repositoriesWithoutInstallation({ ...signedBy(app, dependencies), repos }));
}

/** Prints what `ask` answers of the App `environment` names, as JSON, and answers 0; 2 for a question asked wrong (`mode`, `role`, `needs`), and 1, saying why on stderr, for one GitHub or the key refused. */
async function queryMain({ mode, role, env: environment, needs }: MinterQuery, ask: AppAsk): Promise<number> {
  if (needs !== null || !(GITHUB_ROLES as readonly string[]).includes(role)) {
    console.error(`app token: usage: app-token.ts ${mode} <${GITHUB_ROLES.join("|")}>${needs === null ? "" : ` ${needs}`}`);
    return 2;
  }
  const { A11Y_APP_ID: appId, A11Y_APP_KEY_PATH: keyPath, A11Y_APP_INSTALLATION_ID: installationId } = environment;
  if (!appId || !keyPath) {
    console.error("app token: A11Y_APP_ID and A11Y_APP_KEY_PATH must both be set; doctor sets them from the host's declaration");
    return 2;
  }
  return printAnswer(() => ask({ appId, keyPath, ...(installationId && { installationId }) }));
}

/** Prints what `answer` answers as JSON and answers 0, or says why not on stderr and answers 1. */
async function printAnswer(answer: AnswerRun): Promise<number> {
  try {
    process.stdout.write(JSON.stringify(await answer()));
    return 0;
  } catch (error) {
    console.error(Error.isError(error) ? error.message : String(error));
    return 1;
  }
}

/** The grant of `app`'s installation, read with a key read through `dependencies`. */
async function readGrant(app: AppIdentity, dependencies: AppTokenDependencies): Promise<InstallationGrant> {
  return installationGrant(signedBy(app, dependencies));
}

/** What a question of GitHub as the App `app` itself is asked with: the key read through `dependencies` (the default reads the file at the app's key path), and the `fetch` and clock they give. */
function signedBy(app: AppIdentity, dependencies: AppTokenDependencies): AsTheApp {
  const readKey = dependencies.readKey ?? ((path: string) => readFileSync(path, "utf8"));
  const privateKey = readPrivateKey(readKey, app.keyPath);
  const fetch = dependencies.fetch ?? ((url, init) => globalThis.fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }));
  const now = (dependencies.now ?? (() => Math.floor(Date.now() / 1000)))();
  return { app, privateKey, fetch, now, apiBase: dependencies.apiBase };
}
