// @ts-check
/**
 * module: the one sound file the plugin writes, a reply for `afplay`, and its removal by whichever process finds it left behind (HEY-70)
 */
import { rmSync } from "node:fs";
import { basename, dirname } from "node:path";

export const TEMPORARY_PREFIX = "agent-org-voice-";
export const REPLY_FILE = "reply.wav";

/** Removes the reply `file` of a player whose own clean-up may never run, with its directory. Only a file this plugin made is touched. */
export function discardReplyFile(file: string): void {
  const directory = dirname(file);
  if (basename(file) !== REPLY_FILE || !basename(directory).startsWith(TEMPORARY_PREFIX)) return;
  rmSync(directory, { recursive: true, force: true });
}
