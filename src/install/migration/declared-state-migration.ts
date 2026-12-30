/**
 * THE MESSAGING AND VOICE FILES OF A HOST THAT DECLARES A `stateDir` (HEY-600): their readers built the default folder themselves, so such a host has its ledger, queue and voiceprint there while
 * everything else is in the declared one. This moves each entry of `messaging/` and `voice/` into the same folder of the declared directory, leaving a link at the old path (ADR 0025).
 *
 * ENTRY BY ENTRY, not the two folders whole: the declared folder may already hold a `voice/`, and a whole-folder move would stop at a standing pair. AN ENTRY AT BOTH PATHS keeps the declared one; the old
 * one is set aside at the top of the state directory, not inside `messaging/` or `voice/`, whose readers list them. Nothing is merged or deleted (HEY-569). NOTHING ELSE in the default folder moves.
 * A socket is passed over: it belongs to a running helper, which makes a new one when it starts. A declared folder on another filesystem is reached by a link, as `folder-move.ts` says.
 */
import { lstatSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";

import { defaultStateDirectory } from "../../host/default-state-directory.ts";
import { attempt } from "../../lib/attempt.ts";
import { declaredStateDirectory } from "../../ticket-mode/jobserver/ticket-state-directory.ts";
import { messagingHostFilePath } from "../paths.ts";
import { nameStamp } from "../write-atomic.ts";
import type { DeclaredStateSeams, FolderMove } from "./declared-state-migration.types.ts";
import { isWaitingToMove, moveFolder } from "./folder-move.ts";
import type { MovableFolder, Warn } from "./index.types.ts";
import { entryNames, isOneAtBothPaths } from "./state-directory-migration.ts";

/** The folders that move, and the mode a new one is made with: `chairman:queue add` refuses a `messaging/` others can read. */
const FOLDERS = [{ name: "messaging", mode: 0o700 }, { name: "voice", mode: 0o777 }] as const;

/**
 * Move what the messaging and voice readers left in the default state directory into the one the host declares.
 * @param seams the home, the environment and where warnings go
 * @param seams.home the machine's home the default state directory sits under
 * @param seams.environment the update's environment, with `ATOMAUT_HOST` naming its host file
 * @param seams.warn where warnings go
 * @returns one line per entry that moved or was set aside; none for a host that declares no `stateDir`
 */
export function migrateDeclaredState({ home, environment, warn }: DeclaredStateSeams): string[] {
  const declared = declaredStateDirectory(messagingHostFilePath(environment, home));
  if (declared === undefined) return [];
  return FOLDERS.flatMap(({ name, mode }) => moveEntries({ from: join(defaultStateDirectory(home), name), to: join(declared, name), declared, mode }, warn));
}

/** Move each entry of the folder `from` into `to`, a folder of the `declared` state directory, made with `mode` when an entry waits to go into it; a failure is said on `warn`. One that cannot be made is said by the move that needs it. */
function moveEntries({ from, to, declared, mode }: FolderMove, warn: Warn): string[] {
  const entries = entryNames(from, warn).filter((name) => !isSocket(join(from, name))).map((name): MovableFolder => ({
    old: join(from, name), next: join(to, name), what: "state entry", isLeftover: () => true, isWrittenOutside: () => false,
    asideIn: () => join(declared, `left-in-old-${nameStamp()}-${basename(from)}-${name}`),
  }));
  if (entries.some(isWaitingToMove)) attempt(() => mkdirSync(to, { recursive: true, mode }));
  return entries.filter((entry) => !isOneAtBothPaths(entry)).flatMap((entry) => moveFolder(entry, warn));
}

/** Whether `path` is a socket. */
const isSocket = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false })?.isSocket() ?? false;
