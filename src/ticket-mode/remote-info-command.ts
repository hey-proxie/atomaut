// @ts-check
import { boardKeyPath, readBoardKey } from "./remote-access/board-key.ts";
import type { RemoteInfo } from "./remote-access/remote-info-parsing.types.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import type { KeyReader, RemoteInfoOptions } from "./remote-info-command.types.ts";

/**
 * What this machine's board answers as, for another board to reach it. REFUSES when stdout is a terminal, and when the board has no key yet.
 * The key goes only to a pipe: another machine's board reads it over ssh, so a person at a terminal would have it on their screen.
 * @param settings the board's settings: its port, its state folder and its terminal address
 * @param options what the caller asks for
 * @param options.toTerminal whether stdout is a terminal
 * @param readKey reads the board key from the given file path
 */
export function remoteInfo(settings: TicketSettings, { toTerminal }: RemoteInfoOptions, readKey: KeyReader = readBoardKey): RemoteInfo {
  if (toTerminal) throw new Error("this prints the board's key for another machine's board to read over ssh, so it refuses to print it to a terminal");
  return { port: settings.port, key: readKey(boardKeyPath(settings.stateDir)), terminal: settings.terminal };
}
