/**
 * Where the sessions' memory folders are and the preload that sends small folders into them (HEY-487, ADR 0037): `/dev/shm/atomaut-<uid>`, and `<state>/preloads/memory-folder-<hash>/preload.cjs`.
 * A host with no `/dev/shm`, or one that is not a writable tmpfs, has no place, and everything is as it was.
 */
import { createHash } from "node:crypto";
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, statfsSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { homedir, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { attempt } from "../../lib/attempt.ts";
import { privateBase } from "../../test-host/private-temporary.ts";
import type { MemoryFolderPlace, MemoryPlaceGiven, MemoryPlaceSeams } from "./place.types.ts";

const SHARED_MEMORY = "/dev/shm";

/** `statfs`'s type of a tmpfs. */
const TMPFS = 0x01_02_19_94;

/** The file Node is told to load, and the files it requires. Each is installed at the same path, as `.cjs`. */
const PRELOAD = "preload.ts";
const REQUIRED_BY_PRELOAD = ["preload/folder-plan.ts", "preload/links.ts"];

const PRELOAD_SOURCES = fileURLToPath(new URL(".", import.meta.url));

/**
 * The base of the account's own memory folders, where a test run of a session may also keep its run root.
 * @param uid the account's user id
 * @param root the shared memory filesystem
 */
export const accountMemoryBase = (uid: number = process.getuid?.() ?? -1, root: string = SHARED_MEMORY): string => join(root, `atomaut-${uid}`);

/** This machine's reads. */
export const liveMemoryPlaceSeams = (): MemoryPlaceSeams => ({
  root: SHARED_MEMORY, uid: process.getuid?.() ?? -1, filesystemType: (path) => statfsSync(path).type, access: (path) => accessSync(path, constants.W_OK | constants.X_OK),
  temporaryBase: privateBase(), accountTemporaryBase: privateBase({}, userInfo().homedir || homedir()),
});

/**
 * The base of the memory folders of the board that `seams` describes, whether or not it is there.
 * @param seams what tells the board's base apart
 */
export const memoryBaseOf = (seams: MemoryPlaceSeams): string => `${accountMemoryBase(seams.uid, seams.root)}${otherBoardSuffix(seams)}`;

/**
 * The memory folders' place on this host, with its base made and the preload installed; undefined where `/dev/shm` is absent, and undefined and said where it cannot be used. Never throws.
 * @param given where the preload is installed, where a refusal is said, and the reads
 * @param given.stateDir the board's state directory
 * @param given.say receives why a host that has `/dev/shm` gets no memory folders
 * @param given.seams what the host is read through
 */
export function memoryPlaceOf({ stateDir, say, seams = liveMemoryPlaceSeams() }: MemoryPlaceGiven): MemoryFolderPlace | undefined {
  if (!existsSync(seams.root)) return undefined;
  const made = attempt(() => ({ base: makeMemoryBase(seams), preload: installPreload(stateDir) }));
  if (made.ok) return made.value;
  say(`no memory folders, so small folders stay on the drive: ${Error.isError(made.error) ? made.error.message.split("\n", 1)[0] : String(made.error)}`);
  return undefined;
}

/**
 * The base of the memory folders, made with mode 700. THROWS for a root that is not a writable tmpfs, and for a base that is not this user's own directory: `/dev/shm` is writable by everyone, so another user can have made it first.
 * @param seams what the host is read through
 */
function makeMemoryBase(seams: MemoryPlaceSeams): string {
  if (seams.filesystemType(seams.root) !== TMPFS) throw new Error(`${seams.root} is not a tmpfs`);
  seams.access(seams.root);
  const base = memoryBaseOf(seams);
  ensureMemoryBase(base, seams.uid);
  return base;
}

/**
 * What tells the base of a board with temporary folders of its own (another `HOME`, a test's board) from the account's: its sweep removes what its queue does not name, so sharing one base it would take the
 * folders of a live board that is down. Empty for the account's own.
 * @param seams the host's reads
 * @param seams.temporaryBase the base of this board's temporary folders
 * @param seams.accountTemporaryBase the base the account's own board has
 */
function otherBoardSuffix({ temporaryBase, accountTemporaryBase }: MemoryPlaceSeams): string {
  return resolve(temporaryBase) === resolve(accountTemporaryBase) ? "" : `-${createHash("sha256").update(resolve(temporaryBase)).digest("hex").slice(0, 8)}`;
}

/**
 * Make `base` if it is not there, and hold it to `uid`'s own directory of mode 700. THROWS otherwise.
 * @param base the base of the memory folders
 * @param uid the user it must belong to
 */
export function ensureMemoryBase(base: string, uid: number = process.getuid?.() ?? -1): void {
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const info = lstatSync(base);
  if (!info.isDirectory() || info.uid !== uid) throw new Error(`${base} is not this user's directory`);
  chmodSync(base, 0o700);
}

/**
 * The preload, copied under the state directory as JavaScript, its types stripped, in a folder named by its content. The file Node loads is written last, so where it is, those it requires are too. An older one is never removed: a live
 * run may name it, and a missing `--require` file stops every `node` command of that run. Answers the file to require.
 * @param stateDirectory the board's state directory
 * @param sources the folder the preload's source files are in
 */
export function installPreload(stateDirectory: string, sources: string = PRELOAD_SOURCES): string {
  const files = [...REQUIRED_BY_PRELOAD, PRELOAD].map((file) => ({ name: installedName(file), text: stripTypeScriptTypes(readFileSync(join(sources, file), "utf8")) }));
  const hash = createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0, 16);
  const folder = join(stateDirectory, "preloads", `memory-folder-${hash}`);
  const preload = join(folder, installedName(PRELOAD));
  if (existsSync(preload)) return preload;
  for (const { name, text } of files) writeWhole(join(folder, name), text);
  return preload;
}

/** The name the source `file` is installed by. PURE. */
const installedName = (file: string): string => file.replace(/\.ts$/, ".cjs");

/**
 * Writes `text` beside `path` and renames it, so no process reads half of it. Another process that writes the same file at the same time writes the same text.
 * @param path the file
 * @param text what it holds
 */
function writeWhole(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const scratch = `${path}.${process.pid}`;
  writeFileSync(scratch, text);
  renameSync(scratch, path);
}
