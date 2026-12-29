import { appToken } from "./cached-token.ts";
import type { AppTokenDependencies } from "./cached-token.types.ts";
import { GITHUB_ROLES, type GithubRole } from "./roles.ts";
import type { PrintTokenOptions, TokenAppOptions } from "./token-command.types.ts";

export async function tokenMain(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies): Promise<number> {
  const role = argv[0] as GithubRole;
  if (!(GITHUB_ROLES as readonly string[]).includes(role)) {
    console.error(`app token: usage: app-token.ts <${GITHUB_ROLES.join("|")}>`);
    return 2;
  }
  return tokenAppMain({ role, environment, dependencies });
}

async function tokenAppMain({ role, environment, dependencies }: TokenAppOptions): Promise<number> {
  const { A11Y_APP_ID: appId, A11Y_APP_KEY_PATH: keyPath, A11Y_APP_TOKEN_DIR: cacheDirectory, A11Y_APP_INSTALLATION_ID: installationId } = environment;
  if (!appId || !keyPath || !cacheDirectory) {
    console.error("app token: A11Y_APP_ID, A11Y_APP_KEY_PATH and A11Y_APP_TOKEN_DIR must all be set; the wrapper sets them from the host's declaration");
    return 2;
  }
  const app = { appId, keyPath, ...(installationId && { installationId }) };
  return printToken({ role, app, cacheDirectory, dependencies });
}

/** Prints the token `appToken` answers for `role`, `app`, `cacheDirectory` and `dependencies`, and answers 0, or says why not on stderr and answers 1. */
async function printToken({ role, app, cacheDirectory, dependencies }: PrintTokenOptions): Promise<number> {
  try {
    process.stdout.write(await tokenTextOf({ role, app, cacheDirectory, dependencies }));
    return 0;
  } catch (error) {
    console.error(Error.isError(error) ? error.message : String(error));
    return 1;
  }
}

/** The token `appToken` answers for `options`: only the token itself. */
async function tokenTextOf(options: PrintTokenOptions): Promise<string> {
  const minted = await appToken(options);
  return minted.token;
}
