// @ts-check
/**
 * The registry reads `package.json` and never imports this file. EVERY CALL TO api.telegram.org IS MADE IN THIS FOLDER AND NOWHERE ELSE. IT IMPORTS CORE'S TYPES ONLY (ADR 0001): the secret by reference, the fetch that cannot leak it and the chairman's ids arrive in `dependencies.messaging`, so core's tests and the contract suite run it against a fake Telegram.
 */
import type { MessagingProvider } from "../../src/plugins/contracts/messaging.ts";
import type { MessagingPair } from "../../src/plugins/contracts/messaging.types.ts";
import type { PluginDependencies } from "../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../src/plugins/manifest/doctor.types.ts";
import type { PluginSettings } from "../../src/plugins/manifest/module.types.ts";
import { telegramChecks } from "./checks.ts";
import { runPairing } from "./pair.ts";
import { createTelegramPollingProvider } from "./poll.ts";
import { createTelegramProvider } from "./send.ts";

const fileOf = (setting: unknown, name: string): string => {
  if (typeof setting !== "string" || setting === "") throw new TypeError(`telegram: messaging.${name} names no file`);
  return setting;
};

/**
 * The Telegram provider for the project's `messaging` key (its paths already resolved): the token, the chairman's chat id and, when `announcementsFile` is declared, the channel's are read
 * HERE, at the moment of building, so a file that has gone wrong since the last check is refused on the run that needed it. With `conversation: true` in the settings (the caller says
 * so, since it is not a setting of the key) it is the polling variant, which also listens. REFUSES a file that is not 0600 and the running user's, naming the path and never its content.
 * @param settings the project's `messaging` block for this plugin, its paths already resolved
 * @param dependencies what core gives the plugin, its `messaging` pieces and fetch among them
 */
export function create(settings: PluginSettings, dependencies: PluginDependencies): MessagingProvider {
  const { readSecretFile, readChairman, readAnnouncementsChatId, redactingFetch, sleep } = dependencies.messaging;
  const token = readSecretFile(fileOf(settings.tokenFile, "tokenFile"));
  const { chatId } = readChairman(fileOf(settings.chairmanFile, "chairmanFile"));
  const announcementsChatId = readAnnouncementsChatId(typeof settings.announcementsFile === "string" ? settings.announcementsFile : null);
  const options = { token, chatId, announcementsChatId, fetch: dependencies.fetch, log: dependencies.log, ...(sleep !== undefined && { sleep }), redactingFetch };
  return settings.conversation === true ? createTelegramPollingProvider(options) : createTelegramProvider(options);
}

/**
 * The rows doctor shows for the plugin: the token file is readable by no one else, and the chairman has paired.
 * @param settings the project's `messaging` block for this plugin
 * @param dependencies what core gives the plugin
 */
export const doctorChecks = (settings: PluginSettings, dependencies: PluginDependencies): readonly PluginCheck[] => telegramChecks(settings, dependencies);

/**
 * The bot's token is the person's to put in a file, and pairing stays `atomaut messaging:pair`, so there are no onboard steps.
 */
export const onboardSteps = [] as const;

/**
 * Prints a one-time code the chairman sends the bot from their own chat, and writes the chairman file when it comes back right. Exit 0 paired, 1 not.
 * @param args the pairing's inputs: the token file, the chairman file and the printer
 * @param args.tokenFile the file the bot's token is read from
 * @param args.chairmanFile the file the chairman's chat id is written to
 * @param args.print the printer the one-time code and the result go through
 * @param dependencies the plugin's dependencies: fetch and the messaging pieces core gives it
 */
export const pair: MessagingPair = async ({ tokenFile, chairmanFile, print }, dependencies) => {
  const result = await runPairing({ token: dependencies.messaging.readSecretFile(tokenFile), chairmanFile, fetch: dependencies.fetch, print, redactingFetch: dependencies.messaging.redactingFetch,
    ...(dependencies.messaging.sleep !== undefined && { sleep: dependencies.messaging.sleep }) });
  return result.paired ? 0 : 1;
};
