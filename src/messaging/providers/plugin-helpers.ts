// @ts-check
import type { MessagingHelpers } from "../../plugins/manifest/messaging.types.ts";
import { readAnnouncementsChatId, readChairman } from "../ledger/state.ts";
import type { Sleep } from "./plugin.types.ts";
import { readSecretFile, redactingFetch, secretFileProblem } from "./secret.ts";

/**
 * The helpers a messaging plugin is given. `sleep` is the caller's clock, when it has injected one.
 * A plugin imports core's types only, so it gets these through `deps.messaging`; they are the same functions every core reader calls, so a file refused for its mode is refused the same way.
 */
export const messagingHelpers = (sleep?: Sleep): MessagingHelpers => ({
  redactingFetch, readSecretFile: (path) => readSecretFile(path), secretFileProblem: (path) => secretFileProblem(path), readChairman, readAnnouncementsChatId, ...(sleep !== undefined && { sleep }),
});
