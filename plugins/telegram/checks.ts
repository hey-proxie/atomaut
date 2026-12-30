// @ts-check
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";

const ok = (name: string, detail: string): PluginCheck => ({ name, ok: true, detail, fix: null });
const failed = (name: string, detail: string, fix: string): PluginCheck => ({ name, ok: false, detail, fix });

const isPath = (value: unknown): value is string => typeof value === "string" && value !== "";

/**
 * The rows of the Telegram messaging plugin, for the paths its settings name.
 * The permissions are judged from the open descriptor before any byte is read, and nothing is fetched or printed, so a row says at most a path, a mode and an owner.
 * An absent chairman file is not a failure: the pairing command writes it, and a check that failed before pairing would be red on the day the feature is first configured.
 * @param settings the messaging settings, which name the token and chairman files
 * @param dependencies the messaging helpers and the file-mode lookup the checks use
 */
export function telegramChecks(settings: PluginSettings, dependencies: Pick<PluginDependencies, "messaging" | "mode">): PluginCheck[] {
  const { tokenFile, chairmanFile } = settings;
  const { secretFileProblem } = dependencies.messaging;
  if (!isPath(tokenFile) || !isPath(chairmanFile)) {
    return [failed("telegram settings", "the messaging key names no tokenFile or no chairmanFile", "set messaging.tokenFile and messaging.chairmanFile in project.json: `atomaut plugin config telegram tokenFile=<path> chairmanFile=<path>`")];
  }
  return [
    tokenRow(tokenFile, secretFileProblem(tokenFile)),
    dependencies.mode(chairmanFile) === null ? unpairedRow(chairmanFile) : pairedRow(chairmanFile, secretFileProblem),
  ];
}

function tokenRow(tokenFile: string, problem: string | null): PluginCheck {
  return problem === null ? ok("telegram token file", `${tokenFile} is readable by no one else (mode 0600, owned by the running user)`)
    : failed("telegram token file", problem, `put the bot's token alone in ${tokenFile} with mode 600 (chmod 600 ${tokenFile})`);
}

function unpairedRow(chairmanFile: string): PluginCheck {
  return ok("telegram chat", `NOT YET PAIRED: ${chairmanFile} is absent, and the pairing command writes it: run \`atomaut messaging:pair\``);
}

function pairedRow(chairmanFile: string, secretFileProblem: PluginDependencies["messaging"]["secretFileProblem"]): PluginCheck {
  const chairman = secretFileProblem(chairmanFile);
  return chairman === null ? ok("telegram chat", `paired: ${chairmanFile} is readable by no one else`)
    : failed("telegram chat", chairman, `chmod 600 ${chairmanFile}, or pair again with \`atomaut messaging:pair\``);
}
