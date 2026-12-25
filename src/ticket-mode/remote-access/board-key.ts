// @ts-check
/**
 * The key never goes in a URL, and never to a browser: a URL lands in browser history, in a shared screen and in a log, and a browser sends its cookies for 127.0.0.1 to every port there. A browser pairs with a one-time code instead (`pairing.ts`) and holds a session of its own (`browser-sessions.ts`).
 */
import { randomBytes } from "node:crypto";
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const KEY_BYTES = 24;
const KEY_SHAPE = new RegExp(`^[0-9a-f]{${KEY_BYTES * 2}}$`);

/**
 * Where the board's key lives under the host's state directory.
 * @param stateDir the host's state directory
 */
export function boardKeyPath(stateDir: string): string {
  return join(stateDir, "tickets", "board.key");
}

/** What to do about a key file that is missing, and about one that is someone else's or holds no key. */
export type KeyRemedies = Readonly<{ missing: string; remake: string }>;

const OWN_KEY: KeyRemedies = {
  missing: "start the instance once with atomaut ticket:serve, which makes it",
  remake: "delete it, and the instance makes a new one at its next start",
};

/** The key in `path`, made first, with mode 600, when there is none. */
export function boardKey(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  createKeyFileIfMissing(path);
  return readBoardKey(path);
}

function createKeyFileIfMissing(path: string): void {
  try {
    writeFileSync(path, `${randomBytes(KEY_BYTES).toString("hex")}\n`, { mode: 0o600, flag: "wx" });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

/**
 * The key in `path`. REFUSES a missing file, a file a user other than `owner` owns or can read, and one that is not a key. Anyone who can read the file can already act as its owner, so a file another user owns, or one whose mode is wider than 600, is refused rather than used.
 * @param path the key file under the state folder
 * @param owner the user id the file must belong to
 * @param remedies what to tell the person about a missing file, and about a file that is someone else's or holds no key
 */
export function readBoardKey(path: string, owner: number | undefined = process.getuid?.(), remedies: KeyRemedies = OWN_KEY): string {
  const fd = openKeyFile(path, remedies);
  try {
    return readKeyFrom(fd, { path, owner, remedies });
  } finally {
    closeSync(fd);
  }
}

function openKeyFile(path: string, remedies: KeyRemedies): number {
  try {
    return openSync(path, "r");
  } catch {
    throw new Error(`${path} does not exist: ${remedies.missing}`);
  }
}

function readKeyFrom(fd: number, file: Readonly<{ path: string; owner: number | undefined; remedies: KeyRemedies }>): string {
  const { mode, uid } = fstatSync(fd);
  if (uid !== file.owner) throw new Error(`${file.path} belongs to another user: ${file.remedies.remake}`);
  if ((mode & 0o077) !== 0) throw new Error(`${file.path} can be read by other users (mode ${(mode & 0o777).toString(8)}): run chmod 600 on it`);
  const key = readFileSync(fd, "utf8").trim();
  if (!KEY_SHAPE.test(key)) throw new Error(`${file.path} does not hold a board key: ${file.remedies.remake}`);
  return key;
}
