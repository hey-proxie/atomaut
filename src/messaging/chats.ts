import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { chatsSeen } from "./inbound.ts";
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
 */
export function main(argv: string[], { home = homedir(), out = (line: string) => console.log(line), err = (line: string) => console.error(line) }: {
        home?: string; out?: (line: string) => void; err?: (line: string) => void;
    } = {}): number {
  if (!takesNoArguments(argv, err)) return EXIT.refused;
  return listChats({ home, out, err });
}

function takesNoArguments(argv: string[], err: (line: string) => void): boolean {
  try {
    parseArgs({ args: argv, allowPositionals: false, options: {} });
    return true;
  } catch (error) {
    err(`messaging:chats: ${describeError(error)} (it takes no arguments)`);
    return false;
  }
}

function listChats({ home, out, err }: { home: string; out: (line: string) => void; err: (line: string) => void; }): number {
  try {
    printChats(home, out);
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
 * @param home the directory the ledger lives under
 * @param out receives each line
 */
function printChats(home: string, out: (line: string) => void): void {
  const chats = chatsSeen(readLedgerLines(defaultLedgerPath(home)));
  for (const line of chats.length === 0 ? [NONE_SEEN] : chats.map((chat) => `${chat.chatId}\t${chat.type}`)) out(line);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
