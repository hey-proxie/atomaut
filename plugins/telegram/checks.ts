// @ts-check
import type { PluginCheck, PluginDeps, PluginSettings } from "../../src/plugins/manifest.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

const isPath = (value: unknown): value is string => typeof value === "string" && value !== "";

/**
 * The rows of the Telegram messaging plugin, for the paths its settings name.
 * The permissions are judged from the open descriptor before any byte is read, and nothing is fetched or printed, so a row says at most a path, a mode and an owner.
 * An absent chairman file is not a failure: the pairing command writes it, and a check that failed before pairing would be red on the day the feature is first configured.
 * @param settings the messaging settings, which name the token and chairman files
 * @param deps the messaging helpers and the file-mode lookup the checks use
 */
export function telegramChecks(settings: PluginSettings, deps: Pick<PluginDeps, "messaging" | "mode">): PluginCheck[] {
  const { tokenFile, chairmanFile } = settings;
  const { secretFileProblem } = deps.messaging;
  if (!isPath(tokenFile) || !isPath(chairmanFile)) {
    return [failed("telegram settings", "the messaging key names no tokenFile or no chairmanFile", "set messaging.tokenFile and messaging.chairmanFile in project.json: `atomaut plugin config telegram tokenFile=<path> chairmanFile=<path>`")];
  }
  const token = secretFileProblem(tokenFile);
  const rows = [token === null ? ok("telegram token file", `${tokenFile} is readable by no one else (mode 0600, owned by the running user)`)
    : failed("telegram token file", token, `put the bot's token alone in ${tokenFile} with mode 600 (chmod 600 ${tokenFile})`)];
  if (deps.mode(chairmanFile) === null) {
    rows.push(ok("telegram chat", `NOT YET PAIRED: ${chairmanFile} is absent, and the pairing command writes it: run \`atomaut messaging:pair\``));
    return rows;
  }
  const chairman = secretFileProblem(chairmanFile);
  rows.push(chairman === null ? ok("telegram chat", `paired: ${chairmanFile} is readable by no one else`)
    : failed("telegram chat", chairman, `chmod 600 ${chairmanFile}, or pair again with \`atomaut messaging:pair\``));
  return rows;
}
