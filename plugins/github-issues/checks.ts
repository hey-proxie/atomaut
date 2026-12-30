// @ts-check
/** The token is read to prove it is there, and never printed. */
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import type { IssuesSettings } from "./index.types.ts";
import { describeSource, issuesSettings, readToken } from "./settings.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (detail: string, fix: string): PluginCheck => ({ name: CHECK_NAME, ok: false, detail, fix });

/**
 * The block names a repository and a prefix, the token is readable from where it says, and a token file is mode 600.
 * @param settings the plugin's settings from host.json
 * @param dependencies the reads and the file mode lookup the check makes
 */
export function tokenCheck(settings: PluginSettings, dependencies: PluginDependencies): PluginCheck {
  const read = settingsOrFailure(settings);
  if ("ok" in read) return read;
  return unreadableTokenCheck(read, dependencies) ?? tokenModeCheck(read, dependencies);
}

const CHECK_NAME = "tracker key";

/** The tracker block of `settings`, read, or the failed check that says what is wrong with it. */
function settingsOrFailure(settings: PluginSettings): IssuesSettings | PluginCheck {
  try {
    return issuesSettings(settings);
  } catch (error) {
    return failed((error as Error).message, "fix tickets.providers.tracker in host.json");
  }
}

/**
 * The failed check of a token `dependencies` cannot read from where `read` says, or null when they can.
 * @param read the settings of the token source
 * @param dependencies the seams the token is read through
 */
function unreadableTokenCheck(read: IssuesSettings, dependencies: PluginDependencies): PluginCheck | null {
  try {
    readToken(read.token, dependencies);
    return null;
  } catch {
    return failed(`nothing readable at ${describeSource(read.token)}`, "keychain" in read.token
      ? `security add-generic-password -a "$USER" -s ${read.token.keychain} -w`
      : `write a GitHub token that can read and write the issues of ${read.owner}/${read.repo} to ${read.token.path} with mode 600`);
  }
}

/**
 * The check of a readable token of `read`: it fails for a token file `dependencies` says others can read.
 * @param read the settings of the token source
 * @param dependencies the seams the file mode is read through
 */
function tokenModeCheck(read: IssuesSettings, dependencies: PluginDependencies): PluginCheck {
  const where = describeSource(read.token);
  const mode = "path" in read.token ? dependencies.mode(read.token.path) : null;
  if (mode !== null && (mode & 0o077) !== 0) return failed(`${where} can be read by other users (mode ${(mode & 0o777).toString(8)})`, `chmod 600 ${where}`);
  return ok(CHECK_NAME, `readable from ${where}, for the issues of ${read.owner}/${read.repo}`);
}
