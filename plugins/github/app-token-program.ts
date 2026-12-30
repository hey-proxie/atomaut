/**
 * module: the GitHub plugin's App-token minter (agent-org#4900, moved here by A11-160)
 *
 * #4900: A GITHUB APP'S INSTALLATION TOKEN, MINTED, CACHED AND REFRESHED BEFORE IT EXPIRES.
 *
 * Every session of a role shared one personal account's 5,000 points an hour and its secondary limit, so the gate and six workers could
 * starve each other (the tick ended 17 times in 30 minutes on `API rate limit already exceeded for user ID 328832207`). An installation token
 * of a GitHub App is a separate principal with its own pool. The wrapper (`wrapper/gh`) asks this file for a role's token and puts it in `GH_TOKEN`; this file
 * does the three things that need code: sign the app's JWT, trade it for an installation token, and keep the token where the next call finds it.
 *
 * WHICH ROLE USES WHICH APP is the code host block's `identity` setting (`package.json`'s manifest); `user-accounts` is the default and this file is not
 * reached for it. THIS FILE NEVER FALLS BACK: it prints a token or it fails naming the stage, and the wrapper that called it is the one
 * that goes back to today's account and records the incident, because only the wrapper knows which account that is.
 *
 * A token is a SECRET: it is written to stdout for the wrapper and to a mode-600 file in a mode-700 directory, and appears in no message
 * this file builds. The same holds for the key: its PATH may be named in a failure, never its bytes.
 *
 * A LEAF: `node:` modules only, and it is run as a program (`node app-token.ts <role>`), so it imports nothing of core. The app's id and key path come from the wrapper's
 * environment, rendered into it from the host file at install time, because importing the host file's reader resolves the project's checkout from
 * the working directory at import, and a minter that refused from `/tmp` would fall back to the shared account for a reason that has
 * nothing to do with the app. Core keeps a reader of the cache this file writes (`src/gh/app-token-cache.ts`: wake refreshes the reviewer's token before it dies) until the reviewer's
 * identity moves in here too (A11-160, step 3); `app-token-cache.test.ts` holds the two to one format.
 *
 * NO TOP-LEVEL `await`: a module graph that has one cannot be `require`d, and this file is in the code host plugin's, which core loads synchronously for row mode (`src/plugins/activation/activate-host-sync.ts`).
 * `main` answers an exit code and never rejects, so the code is set when it settles.
 */
import type { AppTokenDependencies } from "./app-token/cached-token.types.ts";
import { installedMain, ownerInstallationMain, permissionsMain } from "./app-token/query-commands.ts";
import { tokenMain } from "./app-token/token-command.ts";

/**
 * `node app-token.ts <role>`: print the role's token and exit 0, or say why not on stderr and exit 1. The wrapper runs it only for a role
 * `host.json` declares `github-apps`, handing the app in `A11Y_APP_ID`, `A11Y_APP_KEY_PATH` and `A11Y_APP_INSTALLATION_ID` (optional) and the
 * cache directory in `A11Y_APP_TOKEN_DIR`; any of the first two or the directory missing is exit 2, never a mint for something nobody configured.
 * @param argv the subcommand, or the role
 * @param environment the environment the wrapper set
 * @param dependencies the seams a test hands in
 */
export async function main(argv: string[], environment: Record<string, string | undefined>, dependencies: AppTokenDependencies = {}): Promise<number> {
  if (argv[0] === "permissions") return permissionsMain(argv.slice(1), environment, dependencies);
  if (argv[0] === "installation") return ownerInstallationMain(argv.slice(1), environment, dependencies);
  if (argv[0] === "installed") return installedMain(argv.slice(1), environment, dependencies);
  return tokenMain(argv, environment, dependencies);
}
