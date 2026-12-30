/** Whether the command may start: the text, the configuration, the account and the message it answers. */
import { hostMessagingConfig, messagingOffPlace } from "../../config.ts";
import { readLedgerLines } from "../../ledger/ledger.ts";
import { defaultLedgerPath, isAccountDeclared } from "../../ledger/state.ts";
import type { CommandDependencies, CommandMessage, StartConfigured, StartRefused } from "../reply-cli.types.ts";
import { commandSite } from "./command-site.ts";

/**
 * The configuration to send `message` under, or why the command refuses to start, as `dependencies` find the host.
 * @param message the text to send and the message it replies to
 * @param message.text the text to send
 * @param message.replyTo the ref of the chairman's message it answers
 * @param dependencies the command's dependencies
 */
export function checkStart(message: CommandMessage, dependencies: CommandDependencies): StartConfigured | StartRefused {
  const { env, home } = dependencies;
  const flag = flagShapedWord(message.text);
  if (flag !== undefined) return { refusal: flagRefusal(flag) };
  const config = hostMessagingConfig({ ...commandSite(dependencies), home });
  if (!config.enabled) return { refusal: offRefusal(dependencies) };
  if (!isAccountDeclared(env)) return { refusal: "chairman:reply: no GitHub account is declared (GH_CONFIG_DIR, or an agent workspace); refusing to read as whoever `gh` last logged in as (#1967)" };
  if (!isKnownInbound(message.replyTo, defaultLedgerPath(home, env))) {
    return { refusal: `chairman:reply: REFUSED --to ${message.replyTo}: no message from the chairman with that ref is in the ledger, so the reply would answer nothing; nothing was sent` };
  }
  return { config };
}

/**
 * Why the command refuses, for the host `dependencies` describe, whose messaging is off: it names the place it read.
 * @param dependencies the command's dependencies
 */
function offRefusal(dependencies: CommandDependencies): string {
  return `chairman:reply: messaging is OFF (${messagingOffPlace(commandSite(dependencies))}); nothing was sent`;
}

function flagRefusal(word: string): string {
  return `chairman:reply: REFUSED ${JSON.stringify(word)}: it starts with "--", so it reads as a flag and not as words to the chairman. This command takes \`--to <ref>\`, \`--dry-run\` and the text, `
    + "and nothing else (it asks no session); reword the text. Nothing was sent";
}

/**
 * A word is flag-shaped when it is `--` and a letter: `--session=liaison`, `--to`. ANY word, not only the first, because `as of 20:59Z --session=liaison` is the same
 * mistake with a sentence in front of it. `--` followed by a letter and not `--` alone, so an em-dash typed as ` -- ` or a rule of dashes is still prose.
 * Returns the first such word
 * @param text the text to look in
 */
function flagShapedWord(text: string): string | undefined {
  return text.split(/\s+/).find((word) => /^--[A-Za-z]/.test(word));
}

/**
 * `--to` names the chairman's message this answers, and `messaging:measure` reads time-to-answer off it, so a ref no inbound line holds would be a reply that answers nothing.
 * Returns true when it is absent (recorded as null) or the ref of a message the ledger took in
 * @param replyTo the `--to` ref, when one was given
 * @param ledgerPath the path of the ledger to look in
 */
function isKnownInbound(replyTo: string | undefined, ledgerPath: string): boolean {
  return replyTo === undefined || readLedgerLines(ledgerPath).some((line) => line.direction === "in" && line.messageRef === replyTo);
}
