import { homedir } from "node:os";
import { parseArgs } from "node:util";

import type { ChatsListing, ChatsOptions, LineSink } from "./chats.types.ts";
import { chatsSeen } from "./inbound/chat-notices.ts";
import { describeError, readLedgerLines } from "./ledger/ledger.ts";
import { defaultLedgerPath } from "./ledger/state.ts";

export const EXIT = Object.freeze({ ok: 0, failed: 1, refused: 2 });

/** What an empty list says: it is "not yet", not "never", and the listener has to be running for either to change. */
export const NONE_SEEN = "no chat has been seen yet: add the bot to the channel as an administrator and post one message, with `messaging:listen` running";

/**
 * Lists the chats the listener has seen, or refuses an argument. Returns the exit code.
 * @param argv the command-line arguments after the script name, which must be none
 * @param options the injected parts, all optional
 * @param options.home the directory the ledger lives under, so a test owns it
 * @param options.out receives each line of the list
 * @param options.err receives the error text
 * @param options.env the environment, which may name the host file
 */
export function main(argv: string[], { home = homedir(), env: environment = process.env, out = (line: string) => console.log(line), err: error = (line: string) => console.error(line) }: ChatsOptions = {}): number {
  if (!takesNoArguments(argv, error)) return EXIT.refused;
  return listChats({ home, env: environment, out, err: error });
}

function takesNoArguments(argv: string[], writeError: LineSink): boolean {
  try {
    parseArgs({ args: argv, allowPositionals: false, options: {} });
    return true;
  } catch (error) {
    writeError(`messaging:chats: ${describeError(error)} (it takes no arguments)`);
    return false;
  }
}

function listChats({ home, env: environment, out, err }: ChatsListing): number {
  try {
    printChats({ home, env: environment }, out);
    return EXIT.ok;
  } catch (error) {
    err(`messaging:chats: ${describeError(error)}`);
    return EXIT.failed;
  }
}

/**
 * It reads only the ledger, never the configuration or the token, so no later edit can route the secret to this output.
 * It prints the id and the type, not the title, because a title is the chat's own text.
 * The listener is the only caller of `getUpdates` there can be (a second one is a 409), so it writes each chat it sees and this reads them back.
 * @param host where the ledger is
 * @param host.home the home directory the ledger lives under
 * @param host.env the environment, which may name the host file
 * @param out receives each line
 */
function printChats({ home, env: environment }: Pick<ChatsListing, "home" | "env">, out: LineSink): void {
  const chats = chatsSeen(readLedgerLines(defaultLedgerPath(home, environment)));
  const lines = chats.length === 0 ? [NONE_SEEN] : chats.map((chat) => `${chat.chatId}\t${chat.type}`);
  for (const line of lines) out(line);
}
