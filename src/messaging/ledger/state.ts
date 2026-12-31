import { readFileSync } from "node:fs";
import { join } from "node:path";

import { settingsRootOf } from "../../lib/state-files/settings-root.ts";
import { PROJECT_FILE } from "../config/refusal.ts";
import { readSecretFile, secretFileProblem, SecretFileRefusalError } from "../providers/secret.ts";
import type { ChairmanIds } from "./state.types.ts";

export { defaultLedgerPath } from "./ledger-path.ts";

/** A Telegram chat id as the file holds it: one non-zero integer, no sign needed (a private chat is positive, a channel's is negative). */
const CHAT_ID = /^-?[1-9]\d*$/;

/** Returns the first tracker's repository: the rows the chairman is asked about are filed there. `root` is the project's checkout; its declaration is under its settings root (HEY-2). */
export function trackerRepository(root: string): string {
  const path = join(settingsRootOf(root), PROJECT_FILE);
  const declared = JSON.parse(readFileSync(path, "utf8"))?.tracker?.[0]?.repo;
  if (typeof declared !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(declared)) throw new Error(`${path}: tracker[0].repo is not an owner/name`);
  return declared;
}

/**
 * Whether some account is DECLARED, so `gh` will not fall back to a person's
 * @param environment the environment variables, which declare an account through `GH_CONFIG_DIR` or `HERDR_WORKSPACE_ID`
 */
export function isAccountDeclared(environment: Record<string, string | undefined>): boolean {
  return Boolean(environment.GH_CONFIG_DIR) || Boolean(environment.HERDR_WORKSPACE_ID);
}

/**
 * The chairman's ids, from the file `messaging:pair` wrote. Permissions are checked before the content is read.
 * @param path the chairman file, which must be a secret file
 */
export function readChairman(path: string): ChairmanIds {
  const problem = secretFileProblem(path);
  if (problem !== null) throw new SecretFileRefusalError(path, `the chairman file is not usable (${problem}); has \`messaging:pair\` been run?`);
  const { userId, chatId } = parsedIds(path);
  if (!Number.isSafeInteger(userId) || !Number.isSafeInteger(chatId)) throw new SecretFileRefusalError(path, "it holds no integer userId and chatId; pair again");
  return { userId: userId as number, chatId: chatId as number };
}

/**
 * Returns the file's JSON object, or a refusal: a file that is not JSON is not mended by a restart.
 * @param path the chairman file to parse
 */
function parsedIds(path: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed !== null && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    throw new SecretFileRefusalError(path, "it is not valid JSON; pair again", { cause: error });
  }
}

/**
 * The announcements channel's chat id from `messaging.announcementsFile`, which is optional: `null` is "no channel declared" and gives `undefined`, so the
 * provider sends announcements to the chairman's chat as it did before there was one. A file that is declared and holds anything but one integer is a
 * refusal naming the file (never its content), and is never read as "no channel": an announcement that quietly went to the chairman's chat is the
 * defect this read exists to end.
 * @param path the announcements channel file, or null when no channel is declared
 */
export function readAnnouncementsChatId(path: string | null): number | undefined {
  if (path === null) return undefined;
  const held = readSecretFile(path).reveal();
  if (!CHAT_ID.test(held) || !Number.isSafeInteger(Number(held))) throw new SecretFileRefusalError(path, "it holds no chat id (one integer, the announcements channel's); a channel file holds the id alone");
  return Number(held);
}
