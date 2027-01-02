/** Whether the socket of a core is the board's user's own (HEY-698): whoever can put another there is typed to and hears the environment's path. */
import { lstatSync, type Stats } from "node:fs";
import path from "node:path";

import { TerminalUnansweredError } from "../../unanswered.ts";
import { HcUnusableError } from "./unusable.ts";

const OTHERS_WRITE = 0o022;

/**
 * Throws unless `socket` is a socket owned by the user `uid`, in a folder of that user's that nobody else can write to.
 * @param socket the socket's path
 * @param uid the board's user
 */
export function assertOwnSocket(socket: string, uid: number): void {
  const own = statOf(socket);
  if (!own.isSocket() || own.uid !== uid) throw new HcUnusableError(`${socket} is not a socket of the board's user: nothing connects to it`);
  const folder = statOf(path.dirname(socket));
  if (folder.uid !== uid || (folder.mode & OTHERS_WRITE) !== 0) throw new HcUnusableError(`the folder of ${socket} is another user's or others can write to it: nothing connects to it`);
}

function statOf(file: string): Stats {
  try {
    return lstatSync(file);
  } catch (error) {
    throw new TerminalUnansweredError(`hc does not answer: there is no ${file}. The owner of the host starts hc.`, { cause: error });
  }
}
